import React from 'react'
import Link from 'next/link'
import {
  CURRENT_TERMS_EFFECTIVE_DATE,
  CURRENT_TERMS_VERSION,
} from '@/lib/terms'

export const metadata = {
  title: 'Data & Privacy Policy · Community Archive',
  description:
    'What Community Archive collects from archive uploads and opt-in accounts, what stays private, website analytics, and how to opt out or delete your data.',
}

export default function DataPolicyPage() {
  return (
    <div className="container mx-auto max-w-3xl px-4 py-8">
      <div className="mb-6">
        <h1 className="text-3xl font-bold">
          Community Archive Data &amp; Privacy Policy
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Version {CURRENT_TERMS_VERSION} • Effective{' '}
          {CURRENT_TERMS_EFFECTIVE_DATE}
        </p>
      </div>

      <p className="mb-6">
        We are committed to preserving the public history of Twitter/X
        conversations while giving contributors clear control over their data.
        This policy explains what data we collect, how it is made public, what
        analytics we run on this website, and how you can delete your data or
        opt out at any time.
      </p>

      <h2 className="mb-4 mt-8 text-2xl font-semibold">
        How We Collect Twitter/X Data
      </h2>

      <p className="mb-4">
        Community Archive collects public Twitter/X data from people who upload
        their archives or explicitly opt in:
      </p>

      <h3 className="mb-3 mt-6 text-xl font-semibold">
        1. Twitter/X Archive Upload
      </h3>
      <p className="mb-4">
        You can request your archive from X and upload the <code>.zip</code>{' '}
        file here. Your archive is parsed locally in your browser before
        anything is sent to us. The files we upload are:
      </p>

      <ol className="my-5 list-inside list-decimal space-y-2 pl-4">
        <li>Profile and basic account metadata (with your email stripped)</li>
        <li>Tweets, long-form note tweets, and community tweets</li>
        <li>Likes (optional — you can exclude likes before uploading)</li>
        <li>Followers and following lists</li>
      </ol>

      <div className="mb-6 rounded-lg border border-yellow-300 bg-yellow-50 p-4 dark:border-yellow-800 dark:bg-yellow-900/20">
        <p className="mb-1 font-semibold">
          Important note on Twitter Circle &amp; protected tweets
        </p>
        <p className="text-sm">
          If your archive contains Twitter Circle tweets (or tweets from a
          protected account), we do <strong>not</strong> currently detect or
          filter them out, and we do not have firm plans to add Circle-tweet
          detection. If you do not want Circle tweets in the archive,{' '}
          <strong>opt in instead of uploading your archive</strong> — when you
          opt in without uploading an archive, we have no way to access Circle
          tweets and will only collect public tweets.
        </p>
      </div>

      <h3 className="mb-3 mt-6 text-xl font-semibold">
        2. Opt-In Live Preservation (Browser Extension &amp; Daily Updates)
      </h3>
      <p className="mb-4">
        When you explicitly opt in, we preserve your new public tweets going
        forward through our passive browser extension (which reads public tweets
        as extension users browse X, without making extra requests to X) and we
        also do our best to keep opted-in accounts&apos; public tweets up to
        date daily. This includes:
      </p>

      <ul className="my-5 list-inside list-disc space-y-2 pl-4">
        <li>Public tweets as they are posted</li>
        <li>Tweet metadata (timestamps, engagement metrics)</li>
        <li>Media URLs and attachments</li>
        <li>Reply chains and quote tweets</li>
      </ul>

      <h3 className="mb-3 mt-6 text-xl font-semibold">
        Conversation Context (Replies &amp; Quotes)
      </h3>
      <p className="mb-4">
        In addition to tweets authored by people who have uploaded an archive or
        opted in, we also collect public tweets that are replied to or quoted by
        people in the archive, as well as public tweets replying to people in
        the archive, so conversations remain readable in context. We consider
        this fair for preserving public threads, and anyone — whether or not
        they have ever signed up — can sign in and explicitly opt out to remove
        their data and prevent future collection.
      </p>

      <h3 className="mb-3 mt-6 text-xl font-semibold">
        Account Information &amp; What We Do Not Publish
      </h3>
      <p className="mb-4">
        We strip email addresses from uploaded Twitter/X archives and never
        publish them. When you sign in to Community Archive, we do store the
        account email and authentication details associated with your login so
        you can manage your settings, uploads, and deletion requests.
      </p>
      <p className="mb-4">We do not collect or publish:</p>

      <ul className="my-5 list-inside list-disc space-y-2 pl-4">
        <li>Direct messages (DMs)</li>
        <li>Email addresses in public datasets or API responses</li>
        <li>
          Twitter Circle or protected tweets via opt-in (we can only see public
          tweets when you opt in)
        </li>
      </ul>

      <h2 className="mb-4 mt-8 text-2xl font-semibold">
        Public Database, API &amp; Bulk Downloads
      </h2>

      <p className="mb-4">
        By uploading an archive or opting in, you confirm that you control the
        X/Twitter account and give Community Archive permission to host, index,
        and publish your contributed data as part of our open public dataset.
        This means:
      </p>

      <ul className="my-5 list-inside list-disc space-y-2 pl-4">
        <li>
          Your contributed tweets (and likes/social graph if uploaded) are
          publicly viewable, searchable, and accessible via our website, API,
          and downloadable bulk data exports.
        </li>
        <li>
          Researchers, developers, community members, and other third parties
          can download and analyze this data for a wide variety of purposes,
          including digital anthropology, apps, and training or fine-tuning
          language models.
        </li>
        <li>
          <strong>No take-backs on third-party copies:</strong> While you can
          delete your data from Community Archive and opt out at any time, we
          cannot recall or erase copies that third parties have already
          downloaded from our API or public data dumps.
        </li>
      </ul>

      <p className="mb-6">
        API docs &amp; instructions for downloading the data{' '}
        <a
          href="https://github.com/TheExGenesis/community-archive/tree/main/docs#docs"
          target="_blank"
          rel="noopener noreferrer"
          className="text-brand"
        >
          are in the GitHub repo
        </a>
        .
      </p>

      <h2 className="mb-4 mt-8 text-2xl font-semibold">
        Deleting Your Data &amp; Opting Out
      </h2>

      <p className="mb-4">
        You remain in control of your participation in Community Archive and can
        delete your data or opt out at any time from your{' '}
        <Link href="/settings" className="text-brand">
          Settings
        </Link>
        :
      </p>

      <ol className="my-5 list-inside list-decimal space-y-2 pl-4">
        <li>
          <strong>Turn off Opt-In:</strong> Toggle off ongoing collection at any
          time to stop collecting new tweets while leaving existing uploads in
          place.
        </li>
        <li>
          <strong>Delete Specific Tweets, an Archive, or All Your Data:</strong>{' '}
          Permanently remove individual tweets, delete an uploaded archive, or
          wipe all of your data held by Community Archive (including uploaded
          archives, stored raw archive files, tweets, likes, followers/following,
          profile data, and tweets collected through opt-in/extension
          pipelines).
        </li>
        <li>
          <strong>Explicit Opt-Out:</strong> Add your account to our explicit
          opt-out list (optionally deleting all existing data at the same time)
          so we permanently exclude your account from future collection and
          serving.
        </li>
      </ol>

      <p className="mb-4 text-sm text-muted-foreground">
        Again, deletion removes your data from Community Archive&apos;s systems
        and stops future exports from including it, but cannot undo copies
        already downloaded elsewhere.
      </p>

      <h2 className="mb-4 mt-8 text-2xl font-semibold">
        Upload Privacy Options
      </h2>

      <ol className="my-5 list-inside list-decimal space-y-2 pl-4">
        <li>
          <strong>Exclude Likes:</strong> You can turn off uploading likes in
          the upload dialog before submitting.
        </li>
        <li>
          <strong>Date Filtering:</strong> You can choose a specific date range
          of tweets to upload.
        </li>
        <li>
          <strong>Remove DMs Locally:</strong> Our uploader never reads direct
          messages, and you can also remove <code>direct-messages.js</code>{' '}
          before uploading if you prefer.
        </li>
      </ol>

      <h2 className="mb-4 mt-8 text-2xl font-semibold">Website Analytics</h2>

      <p className="mb-4">
        We use PostHog and Vercel Analytics to understand website use and
        reliability. PostHog records page views (including URLs, search
        parameters, referrers, and campaign parameters), clicks and other page
        interactions, manually defined product events, browser and device
        context, Web Vitals, network timing, and unhandled browser errors with
        diagnostic context.
      </p>

      <p className="mb-4">
        PostHog session replay records the rendered page and your interactions,
        including non-password form values. Password values remain masked, and
        we do not enable recording of console logs or network request and
        response bodies. The archive ZIP selected for upload is processed
        locally by the application; PostHog does not receive the file&apos;s
        contents through session replay.
      </p>

      <p className="mb-4">
        When you are signed in, PostHog links activity to your Community Archive
        account ID, email address, public username, and public display name so
        we can understand feature use and support account-specific issues.
        PostHog uses cookies and local storage to maintain device and session
        identity. The integration respects your browser&apos;s Do Not Track
        setting. PostHog necessarily receives network metadata to accept an
        event, but we disable IP geolocation enrichment.
      </p>

      <p className="mb-4">
        Analytics records are separate from the public archive. Deleting an
        archive or opting out of tweet streaming does not automatically delete
        prior analytics records; contact us below if you want those records
        removed.
      </p>

      <h2 className="mb-4 mt-8 text-2xl font-semibold">
        Important Considerations &amp; Risks
      </h2>

      <ul className="my-5 list-inside list-disc space-y-2 pl-4">
        <li>
          <strong>Easier Accessibility:</strong> While your public tweets are
          already public on X, Community Archive makes them much easier to
          search, download, and analyze at scale.
        </li>
        <li>
          <strong>Potential Misuse:</strong> Making public posts easier to
          access means third parties could use them in ways we did not intend
          (such as taking posts out of context, profiling an account, or
          targeted outreach). Do not upload an archive or opt in if making your
          public tweets easier to access would put you at risk.
        </li>
        <li>
          <strong>Browser Extension Privacy:</strong> If you use the browser
          extension to help archive opted-in accounts, we keep internal
          contributor IDs only to detect and remove bad actors; they are not
          published publicly.
        </li>
      </ul>

      <h2 className="mb-4 mt-8 text-2xl font-semibold">Contact Us</h2>

      <p className="mb-4">
        If you have questions, privacy concerns, or need help removing data,
        reach out to us on X at{' '}
        <a
          href="https://x.com/exgenesis"
          target="_blank"
          rel="noopener noreferrer"
          className="text-brand"
        >
          @exgenesis
        </a>
        , on{' '}
        <a
          href="https://discord.gg/RArTGrUawX"
          target="_blank"
          rel="noopener noreferrer"
          className="text-brand"
        >
          Discord
        </a>
        , or on{' '}
        <a
          href="https://github.com/TheExGenesis/community-archive"
          target="_blank"
          rel="noopener noreferrer"
          className="text-brand"
        >
          GitHub
        </a>
        .
      </p>

      <div className="mt-8 border-t border-border pt-6">
        <p className="text-md text-muted-foreground">
          For more detailed information on the specific archive files processed
          from your Twitter/X export, including examples, see{' '}
          <a
            href="https://github.com/TheExGenesis/community-archive/blob/main/docs/archive_data.md"
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-brand"
          >
            Twitter Archive Data Details
          </a>
          .
        </p>
      </div>
    </div>
  )
}
