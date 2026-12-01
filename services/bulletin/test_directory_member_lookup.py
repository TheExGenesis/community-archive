"""public.directory_member_by_account_id against the canonical directory view.

Runs in the same named disposable loopback database as test_membership_read.py.
Local PostgreSQL 14 evaluates the view with its owner's rights, so the view here
is the directory as the service role sees it; the anon-role cases call the
function under production's row-level security policies.
"""
import datetime as dt
import os
from pathlib import Path
import re
import unittest
from unittest.mock import patch

import psycopg
from psycopg.rows import dict_row

import jev_author
from test_membership_read import FIXTURE

ROOT = Path(__file__).resolve().parents[2]
COLUMNS = ('account_id,username,account_display_name,created_at,num_tweets,num_followers,'
           'num_following,num_likes,bio,website,location,avatar_media_url,archive_at,'
           'archive_uploaded_at,directory_id,has_archive,is_opted_in,opted_in_at,joined_at')
# Production policies: anon sees no tombstoned account and only opted-in consent rows.
RLS = '''
ALTER TABLE public.all_account ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.all_profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.archive_upload ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.optin ENABLE ROW LEVEL SECURITY;
CREATE POLICY visible ON public.all_account FOR SELECT USING (is_tombstone IS NOT TRUE);
CREATE POLICY visible ON public.all_profile FOR SELECT USING (true);
CREATE POLICY visible ON public.archive_upload FOR SELECT USING (true);
CREATE POLICY visible ON public.optin FOR SELECT USING (opted_in = true);
GRANT SELECT ON public.all_account, public.all_profile, public.archive_upload, public.optin TO anon;
'''


class DirectoryMemberLookupTests(unittest.TestCase):
    def setUp(self):
        self.db = psycopg.connect(os.environ['BULLETIN_MEMBERSHIP_TEST_DSN'], row_factory=dict_row)
        if self.db.info.host != '127.0.0.1' or self.db.info.dbname != 'bulletin_membership_test':
            self.db.close()
            raise RuntimeError('Requires the named disposable loopback database')
        self.addCleanup(self.db.close)  # Roll back the entire fixture.
        self.db.execute(FIXTURE)
        directory = (ROOT/'supabase/schemas/040_views.sql').read_text().split('-- public.user_directory\n')[1].split('-- Private Bulletin')[0]
        prereq = (ROOT/'supabase/schemas/032_views_prereq.sql').read_text()
        for source in (prereq, directory):
            source = source.replace(' WITH (security_invoker = true)', '')
            source = re.sub(r'ALTER TABLE .*? OWNER TO "postgres";', '', source)
            self.db.execute(source)
        self.db.execute('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role')
        self.db.execute(RLS)
        migration = next((ROOT/'supabase/migrations').glob('*_directory_member_by_account_id.sql')).read_text()
        self.db.execute(re.sub(r'ALTER FUNCTION .*? OWNER TO postgres;', '', migration))

    def account(self, ident, username, *, archive=None, optin=None, optin_name=None, tombstone=False):
        self.db.execute('''INSERT INTO all_account(account_id,username,is_tombstone,account_display_name,
            created_at,num_tweets,num_following,num_followers,num_likes)
            VALUES(%s,%s,%s,%s,'2010-01-01+00',1,2,3,4)''', (ident, username, tombstone, username.title()))
        self.db.execute("INSERT INTO all_profile(account_id,bio,website,location,avatar_media_url) VALUES(%s,%s,'https://example.org','Lisbon','https://img.example/a.jpg')",
                        (ident, 'bio of '+username))
        for phase in archive or ():
            self.db.execute("INSERT INTO archive_upload(account_id,upload_phase,archive_at) VALUES(%s,%s,now())", (ident, phase))
        if optin is not None:
            self.db.execute("INSERT INTO optin(twitter_user_id,username,opted_in,opted_in_at) VALUES(%s,%s,%s,'2026-01-01+00')",
                            (ident, optin_name or username, optin))

    def lookup(self, ident, role=None):
        if role:
            self.db.execute('SET LOCAL ROLE ' + role)
        try:
            return self.db.execute(f'SELECT {COLUMNS} FROM public.directory_member_by_account_id(%s)', (ident,)).fetchall()
        finally:
            self.db.execute('RESET ROLE')

    def view(self, ident):
        return self.db.execute(f'SELECT {COLUMNS} FROM public.user_directory WHERE account_id=%s', (ident,)).fetchall()

    def seed(self):
        self.account('1', 'archived', archive=['completed'])
        self.account('2', 'Both', archive=['completed', 'uploading', 'completed'], optin=True)
        self.account('3', 'optin_only', optin=True)
        self.account('4', 'new_handle', optin=True, optin_name='old_handle')
        self.db.execute("INSERT INTO optin(twitter_user_id,username,opted_in) VALUES('5','no_account_row',true)")
        self.account('6', 'nonmember')
        self.account('7', 'pending', archive=['uploading'])
        self.account('8', 'declined', optin=False)
        # Archive entry wins over an opt-in that holds the archived member's handle.
        self.account('9', 'renamed', optin=True, optin_name='ARCHIVED')
        # Two consent rows for one account: the earliest one is the entry.
        self.account('10', 'twice', optin=True)
        self.db.execute("INSERT INTO optin(twitter_user_id,username,opted_in,opted_in_at) VALUES('10','twice_older',true,'2025-01-01+00')")
        # Archive member whose consent row is known by handle only.
        self.account('11', 'ByName', archive=['completed'])
        self.db.execute("INSERT INTO optin(username,opted_in,opted_in_at) VALUES('byname',true,'2024-01-01+00')")
        return ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '404', '']

    def test_matches_the_view_for_every_kind_of_account(self):
        ids = self.seed()
        members = {i: self.view(i) for i in ids}
        self.assertEqual([i for i in ids if members[i]], ['1', '2', '3', '4', '5', '10', '11'])
        self.assertEqual(members['4'][0]['username'], 'old_handle')
        self.assertEqual(members['10'][0]['username'], 'twice_older')
        self.assertTrue(members['11'][0]['is_opted_in'])
        for role in (None, 'anon', 'authenticated', 'service_role'):
            for ident in ids:
                self.assertEqual(self.lookup(ident, role), members[ident], (role, ident))
        self.assertEqual(self.lookup(None), [])

    def test_explicit_opt_out_is_excluded_under_the_anon_role(self):
        self.seed()
        # Production shape: an opt-out row has opted_in = false, so anon's RLS hides it.
        self.db.execute('''INSERT INTO optin(twitter_user_id,username,opted_in,explicit_optout) VALUES
            ('1','someone_else',false,true),(NULL,'BOTH',false,true),
            ('3','another',false,true),(NULL,'OLD_HANDLE',false,true)''')
        self.db.execute('SET LOCAL ROLE anon')
        self.assertEqual(self.db.execute('SELECT count(*) n FROM public.optin WHERE explicit_optout').fetchone()['n'], 0)
        self.db.execute('RESET ROLE')
        for ident in ('1', '2', '3', '4'):
            self.assertEqual(self.view(ident), [], ident)
            for role in (None, 'anon', 'authenticated', 'service_role'):
                self.assertEqual(self.lookup(ident, role), [], (role, ident))
        # The opt-out releases the handle: the opt-in that was displaced by the
        # archived member 'archived' is a member again, as in the view.
        self.assertEqual(self.lookup('9', 'anon'), self.view('9'))
        self.assertEqual(self.lookup('9', 'anon')[0]['directory_id'][:6], 'optin:')
        # Still live: withdrawing the opt-out restores the entry on the next read.
        self.db.execute("DELETE FROM optin WHERE explicit_optout")
        self.assertEqual(self.lookup('1', 'anon'), self.view('1'))

    def test_tombstoned_accounts_stay_hidden_for_every_role(self):
        self.account('20', 'gone', archive=['completed'], tombstone=True)
        self.account('21', 'gone_optin', optin=True, tombstone=True)
        for role in (None, 'anon', 'service_role'):
            self.assertEqual(self.lookup('20', role), [], role)
            row, = self.lookup('21', role)
            # As anon sees the view: the consent row remains, account data does not.
            self.assertEqual((row['account_id'], row['username'], row['account_display_name']), ('21', 'gone_optin', 'gone_optin'))
            self.assertEqual([row[k] for k in ('bio', 'num_followers', 'created_at', 'avatar_media_url')], [None]*4)
            self.assertEqual((row['has_archive'], row['is_opted_in']), (False, True))

    def test_definer_function_is_granted_to_api_roles_only(self):
        meta = self.db.execute("""SELECT prosecdef, proconfig FROM pg_proc
            WHERE oid='public.directory_member_by_account_id(text)'::regprocedure""").fetchone()
        self.assertTrue(meta['prosecdef'])
        self.assertEqual(meta['proconfig'], ['search_path=""'])
        self.db.execute('CREATE ROLE outsider')
        for role, expected in [('anon', True), ('authenticated', True), ('service_role', True), ('outsider', False)]:
            allowed = self.db.execute("SELECT has_function_privilege(%s,'public.directory_member_by_account_id(text)','EXECUTE') ok", (role,)).fetchone()['ok']
            self.assertEqual(allowed, expected, role)

    def test_bulletin_author_context_uses_the_lookup_and_falls_back_to_the_view(self):
        self.seed()
        now = dt.datetime(2026, 12, 1, tzinfo=dt.timezone.utc)
        statements = []
        execute = self.db.execute

        class Recorder:
            def execute(_, sql, params=None):
                statements.append(sql)
                return execute(sql, params)

        expected = {'username': 'old_handle', 'account_display_name': 'New_Handle', 'bio': 'bio of new_handle',
                    'website': 'https://example.org', 'location': 'Lisbon', 'num_followers': 3,
                    'links': ['https://example.org'], 'representative_posts': []}
        with patch.object(jev_author, '_get', side_effect=OSError):
            self.assertEqual(jev_author.context(Recorder(), '4', 'old_handle', now), expected)
            self.assertIn('directory_member_by_account_id(%s)', statements[-1])
            self.assertNotIn('user_directory', statements[-1])
            self.assertEqual(jev_author.context(Recorder(), '6', 'nonmember', now),
                             {'username': 'nonmember', 'representative_posts': []})
            self.db.execute('DROP FUNCTION public.directory_member_by_account_id(text)')
            self.assertEqual(jev_author.context(Recorder(), '4', 'old_handle', now), expected)
            self.assertIn('public.user_directory WHERE account_id=%s', statements[-1])


if __name__ == '__main__':
    unittest.main()
