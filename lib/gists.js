import fetch from 'node-fetch';
import MarkdownIt from 'markdown-it';

const md = new MarkdownIt({
	html: true,
	breaks: true,
	linkify: true,
	typographer: true,
});

export const FETCH_TIMEOUT = 10000;
const { GITHUB_USERNAME = 'julianlam', GITHUB_TOKEN } = process.env;

// Optional token raises the API rate limit from 60 to 5000 requests/hour
export const apiInit = ({ method, headers = {} } = {}) => ({
	signal: AbortSignal.timeout(FETCH_TIMEOUT),
	...(method ? { method } : {}),
	headers: {
		...(GITHUB_TOKEN ? { Authorization: `Bearer ${GITHUB_TOKEN}` } : {}),
		...headers,
	},
});

async function getHTML(url) {
	const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
	if (!response.ok) {
		throw new Error(`Failed to fetch ${url}: ${response.status}`);
	}
	const markdown = await response.text();
	return md.render(markdown);
}

async function getMetadata(url) {
	const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
	if (!response.ok) {
		throw new Error(`Failed to fetch ${url}: ${response.status}`);
	}
	return response.json();
}

export const getGists = async () => {
	let gists = [];
	let _currentSet = null;
	let _currentPage = 1;
	let etag;
	while (_currentSet === null || (Array.isArray(_currentSet) && _currentSet.length)) {
		// eslint-disable-next-line no-await-in-loop
		const response = await fetch(`https://api.github.com/users/${GITHUB_USERNAME}/gists?per_page=100&page=${_currentPage}`, apiInit());
		if (!response.ok) {
			throw new Error(`GitHub API request failed: ${response.status}`);
		}

		if (_currentPage === 1) {
			etag = response.headers.get('etag');
		}

		// eslint-disable-next-line no-await-in-loop
		_currentSet = await response.json();
		gists = gists.concat(_currentSet);

		_currentPage += 1;
	}

	// Filter out non-blog gists
	gists = gists.filter(gist => (gist.description || '').indexOf('#blog') !== -1);

	gists = await Promise.all(gists.map(async (gist) => {
		gist.name = Object.keys(gist.files).find(name => name !== 'meta.json');
		if (!gist.name) {
			return null;
		}

		try {
			gist.html = await getHTML(gist.files[gist.name].raw_url);
			gist.metadata = gist.files['meta.json'] ? await getMetadata(gist.files['meta.json'].raw_url) : {};
		} catch (err) {
			console.error(`Skipping gist ${gist.id}: ${err.message}`);
			return null;
		}

		return gist;
	}));
	gists = gists.filter(Boolean);

	// Drop future-dated posts and shape each entry for the view layer
	const gistsMap = new Map();
	gists.forEach((gist) => {
		const { name, html, metadata } = gist;
		const when = new Date(parseInt(metadata.timestamp, 10) || gist.created_at);

		if (when > Date.now()) {
			return;
		}

		gistsMap.set(name, {
			id: gist.id,
			name,
			html,
			gist_url: gist.html_url,
			comments: gist.comments,
			title: (gist.description || '').replace('#blog', ''),
			created_at: gist.created_at,
			timestamp: when.getTime(),
			dateString: when.toLocaleString(),
		});
	});

	return { gists: gistsMap, etag };
};

// HEAD freshness check against GitHub. Pure: the caller supplies the ETag it
// holds, and the result tells it whether a full refetch is needed.
export const headGists = async (etag) => {
	const response = await fetch(`https://api.github.com/users/${GITHUB_USERNAME}/gists`, apiInit({
		method: 'head',
		...(etag ? { headers: { 'If-None-Match': etag } } : {}),
	}));

	return { ok: response.ok, status: response.status, etag: response.headers.get('etag') };
};