import fetch from 'node-fetch';
import MarkdownIt from 'markdown-it';
import sanitizeHtml from 'sanitize-html';
import { apiInit } from './gists.js';
import { read, write } from './cache.js';

// Gist comments, cached in memory and on disk under `assets/comments/<gistId>.json`,
// mirroring the gist feed cache in lib/cache.js. Freshness is driven by the comment
// count that the gist feed already carries (`gist.comments`): when the count changes,
// the cache is stale and gets refreshed. A periodic revalidation also catches edits
// and deletions that leave the count unchanged.

const md = new MarkdownIt({
	html: true,
	breaks: true,
	linkify: true,
	typographer: true,
});

// Sanitization config mirroring NodeBB's posts.sanitize (src/posts/parse.js).
// Comment bodies are user-authored markdown rendered with html: true, so this is
// what keeps arbitrary HTML/JS out of the page.
const allowedTags = sanitizeHtml.defaults.allowedTags.concat([
	'ins', 'del', 'img', 'button',
	'video', 'audio', 'source', 'iframe', 'embed',
]);

const nonBooleanAttributes = ['accesskey', 'class', 'contenteditable', 'dir',
	'draggable', 'dropzone', 'hidden', 'id', 'lang', 'spellcheck', 'style',
	'tabindex', 'title', 'translate', 'aria-*', 'data-*'];

const allowedAttributes = {
	...sanitizeHtml.defaults.allowedAttributes,
	a: ['href', 'name', 'hreflang', 'rel', 'target', 'type'],
	img: ['alt', 'height', 'ismap', 'src', 'usemap', 'width', 'srcset'],
	iframe: ['height', 'name', 'src', 'width', 'allow', 'frameborder'],
	video: ['autoplay', 'playsinline', 'controls', 'height', 'loop', 'muted', 'poster', 'preload', 'src', 'width'],
	audio: ['autoplay', 'controls', 'loop', 'muted', 'preload', 'src'],
	source: ['type', 'src', 'srcset', 'sizes', 'media', 'height', 'width'],
	embed: ['height', 'src', 'type', 'width'],
};

// Every allowed tag gets the common global attributes (mirrors Posts.configureSanitize)
allowedTags.forEach((tag) => {
	allowedAttributes[tag] = [...(allowedAttributes[tag] || []), ...nonBooleanAttributes];
});

const sanitizeConfig = { allowedTags, allowedAttributes };

export const renderComment = body => sanitizeHtml(md.render(body || ''), sanitizeConfig);

// At most this old before the cache is considered stale, even when the comment
// count is unchanged (covers comment edits and delete+add churn)
const REFRESH_INTERVAL = 60 * 60 * 1000;

// gistId -> { count, fetchedAt, comments }
const _comments = new Map();
// gistId -> in-flight refresh promise, shared by concurrent requests
const _inFlight = new Map();

const cacheFile = gistId => `comments/${gistId}.json`;

// File-backed fallback: hydrate the in-memory cache for a gist when it is missing
const loadFromDisk = (gistId) => {
	if (_comments.has(gistId)) {
		return _comments.get(gistId);
	}

	const data = read(cacheFile(gistId));
	if (data && Array.isArray(data.comments)) {
		_comments.set(gistId, data);
		return data;
	}

	return null;
};

const fetchComments = async (gist) => {
	let comments = [];
	let page = 1;

	for (;;) {
		// eslint-disable-next-line no-await-in-loop
		const response = await fetch(`https://api.github.com/gists/${gist.id}/comments?per_page=100&page=${page}`, apiInit());
		if (!response.ok) {
			throw new Error(`GitHub API request failed: ${response.status}`);
		}

		// eslint-disable-next-line no-await-in-loop
		const set = await response.json();
		if (!Array.isArray(set) || !set.length) {
			break;
		}

		comments = comments.concat(set);
		page += 1;
	}

	const entry = {
		count: comments.length,
		fetchedAt: Date.now(),
		comments: comments
			.sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
			.map(comment => ({
				id: comment.id,
				login: comment.user ? comment.user.login : null,
				url: comment.user ? comment.user.html_url : null,
				avatar_url: comment.user ? comment.user.avatar_url : null,
				created_at: comment.created_at,
				dateString: new Date(comment.created_at).toLocaleString(),
				html: renderComment(comment.body),
			})),
	};

	_comments.set(gist.id, entry);
	write(cacheFile(gist.id), entry);
	return entry;
};

const refresh = (gistId, gist) => {
	const inFlight = fetchComments(gist).catch((err) => {
		console.warn(`Comment fetch failed for gist ${gistId}: ${err.message}`);
		return null;
	}).finally(() => {
		_inFlight.delete(gistId);
	});

	_inFlight.set(gistId, inFlight);
	return inFlight;
};

// Returns the rendered comments for a gist, or null when none are available yet.
// Stale-while-revalidate: a stale-but-present cache is served immediately while
// the refresh runs in the background; on a cold miss the fetch is awaited.
export const getComments = async (gist) => {
	const cached = loadFromDisk(gist.id);

	if (cached && cached.count === gist.comments && Date.now() - cached.fetchedAt < REFRESH_INTERVAL) {
		return cached.comments;
	}

	if (cached) {
		// stale: serve what we have, refresh in the background
		refresh(gist.id, gist);
		return cached.comments;
	}

	if (_inFlight.has(gist.id)) {
		// a fetch is already running; share it rather than firing a parallel request
		const entry = await _inFlight.get(gist.id);
		return entry ? entry.comments : null;
	}

	const entry = await refresh(gist.id, gist);
	return entry ? entry.comments : null;
};