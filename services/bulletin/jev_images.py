"""Machine descriptions of a candidate's photos for the Jev value pass.

Optional: without GROQ_API_KEY the value pass reads the tweet text only. A
photo is often the whole point of a post (a joke's punchline, the thing being
asked about), and the text alone misleads the board question. Descriptions are
sent to the scoring model with the tweet and are never stored or logged.
"""
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).with_name('vendor') / 'tweet_plaintext'))
import tweet_plaintext as plaintext  # noqa: E402

MODEL = 'qwen/qwen3.6-27b'
URL = 'https://api.groq.com/openai/v1/chat/completions'
MAX_PHOTOS = 2
MAX_CHARACTERS = 600
# A run's ceiling on Groq requests; about 1,700 tokens each in the trial.
MAX_CALLS = 300
PROMPT = ('Describe this image briefly for someone deciding what the tweet means. '
    'Transcribe meaningful text. Say plainly if it is a meme, joke, screenshot, '
    'selfie or ordinary photo. Two or three sentences.')


def enabled():
    return bool(os.environ.get('GROQ_API_KEY'))


def photo_urls(tweet_id):
    """Photo URLs of the tweet as the gateway currently serves it."""
    payload = plaintext.fetch_context(tweet_id, 'single',
        os.environ['CLICKHOUSE_ANALYTICS_API_TOKEN'], os.environ['CLICKHOUSE_ANALYTICS_API_URL'])
    records, _, _ = plaintext.normalize_payload(payload)
    urls = []
    for media in (records.get(tweet_id) or {}).get('media') or []:
        kind = media.get('mediaType') or media.get('media_type') or media.get('type')
        url = media.get('mediaUrl') or media.get('media_url') or media.get('url')
        if kind == 'photo' and isinstance(url, str) and url.startswith('https://'):
            urls.append(url)
    return urls[:MAX_PHOTOS]


def describe_one(url, text, key):
    body = json.dumps({'model': MODEL, 'temperature': 0.2, 'max_completion_tokens': 400,
        'reasoning_effort': 'none', 'messages': [{'role': 'user', 'content': [
            {'type': 'text', 'text': PROMPT + '\n\nTweet text: ' + json.dumps(text[:600], ensure_ascii=False)},
            {'type': 'image_url', 'image_url': {'url': url}}]}]}).encode()
    request = urllib.request.Request(URL, data=body, method='POST', headers={
        'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json',
        'User-Agent': 'community-archive-bulletin/1'})
    with urllib.request.urlopen(request, timeout=45) as response:
        content = json.load(response)['choices'][0]['message']['content']
    if not isinstance(content, str) or not content.strip():
        raise ValueError('empty_image_description')
    return ' '.join(content.split())[:MAX_CHARACTERS]


def describe(source, counts):
    """(descriptions, summary) for one candidate. Never raises: a photo that
    cannot be read is counted and the tweet is scored on what remains."""
    summary = {'described': 0, 'failed': 0}
    key = os.environ.get('GROQ_API_KEY')
    if not key:
        return [], None
    try:
        urls = photo_urls(source['tweet_id'])
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        counts['image_lookups_failed'] = counts.get('image_lookups_failed', 0) + 1
        return [], {**summary, 'failed': 1}
    descriptions = []
    for url in urls:
        if counts.get('image_calls', 0) >= MAX_CALLS:
            summary['failed'] += 1
            continue
        counts['image_calls'] = counts.get('image_calls', 0) + 1
        try:
            descriptions.append(describe_one(url, source['full_text'], key))
        except (OSError, ValueError, KeyError, TypeError, IndexError):
            summary['failed'] += 1
    summary['described'] = len(descriptions)
    counts['images_described'] = counts.get('images_described', 0) + len(descriptions)
    counts['images_failed'] = counts.get('images_failed', 0) + summary['failed']
    return descriptions, summary
