import fetch from 'node-fetch';
import MarkdownIt from 'markdown-it';
import { apiInit, FETCH_TIMEOUT } from './gists.js';
import { read, write } from './cache.js';

const md = new MarkdownIt({
	html: true,
});

const ABOUT_GIST_ID = process.env.GITHUB_ABOUT_GIST;

// At most one GitHub fetch per REFRESH_INTERVAL, shared by concurrent requests
const REFRESH_INTERVAL = 60 * 1000;
let _aboutHtml = null;
let lastFetch = 0;
let inFlight = null;

// File-backed fallback: hydrate the in-memory copy from disk when it is empty
const loadFromDisk = () => {
	if (_aboutHtml) {
		return;
	}

	const data = read('about.json');
	if (data && typeof data.html === 'string') {
		_aboutHtml = data.html;
		// Treat the cached copy as fresh for one refresh window; the next request
		// after that will attempt a live fetch
		lastFetch = Date.now();
	}
};

export const enabled = () => Boolean(ABOUT_GIST_ID);

export const getAbout = async () => {
	if (!ABOUT_GIST_ID) {
		throw new Error('GITHUB_ABOUT_GIST is not set');
	}

	if (_aboutHtml && Date.now() - lastFetch < REFRESH_INTERVAL) {
		return _aboutHtml;
	}

	if (inFlight) {
		return inFlight;
	}

	lastFetch = Date.now();
	inFlight = (async () => {
		try {
			const response = await fetch(`https://api.github.com/gists/${ABOUT_GIST_ID}`, apiInit());
			if (!response.ok) {
				throw new Error(`GitHub API request failed: ${response.status}`);
			}

			const gist = await response.json();
			const name = Object.keys(gist.files).find(file => file.endsWith('.md'));
			if (!name) {
				throw new Error('About gist contains no markdown file');
			}

			const rawResponse = await fetch(gist.files[name].raw_url, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
			if (!rawResponse.ok) {
				throw new Error(`Failed to fetch ${gist.files[name].raw_url}: ${rawResponse.status}`);
			}

			const html = md.render(await rawResponse.text());
			_aboutHtml = html;
			write('about.json', { html, cachedAt: Date.now() });
			return html;
		} catch (err) {
			console.warn(`About fetch failed, serving cached content: ${err.message}`);

			// Fallback chain: stale in-memory copy, then the file-backed cache
			if (!_aboutHtml) {
				loadFromDisk();
			}

			if (_aboutHtml) {
				return _aboutHtml;
			}

			throw err;
		}
	})().finally(() => {
		inFlight = null;
	});

	return inFlight;
};
