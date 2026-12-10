import fs from 'fs';
import path, { dirname } from 'path';
import { fileURLToPath } from 'url';
import { getGists, headGists } from './gists.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const assetsDir = path.join(__dirname, '..', 'assets');

// Central caching layer for the gist feed: the in-memory cache, GitHub
// freshness tracking (ETag + periodic HEAD checks), and a file-backed fallback
// under `assets/` so a restart can serve instantly instead of re-fetching.

// ---------- file-backed layer ----------

export const read = (name) => {
	try {
		return JSON.parse(fs.readFileSync(path.join(assetsDir, name), 'utf8'));
	} catch (err) {
		if (err.code !== 'ENOENT') {
			console.warn(`Cache read failed (${name}): ${err.message}`);
		}
		return null;
	}
};

export const write = (name, data) => {
	try {
		const file = path.join(assetsDir, name);
		fs.mkdirSync(path.dirname(file), { recursive: true });
		const tmp = `${file}.tmp`;
		fs.writeFileSync(tmp, JSON.stringify(data));
		fs.renameSync(tmp, file);
	} catch (err) {
		console.error(`Cache write failed (${name}): ${err.message}`);
	}
};

// ---------- in-memory gist cache ----------

export const _gists = new Map();
let _gistsETag;

// File-backed fallback: hydrate the in-memory cache from disk when it is empty
// (e.g. after a restart), so the first request can serve without re-fetching
export const loadFromDisk = () => {
	if (_gists.size) {
		return;
	}

	const data = read('gists.json');
	if (!data || !Array.isArray(data.gists)) {
		return;
	}

	_gistsETag = data.etag;
	data.gists.forEach(([key, value]) => _gists.set(key, value));
};

const saveToDisk = () => {
	write('gists.json', { etag: _gistsETag, cachedAt: Date.now(), gists: [..._gists] });
};

// Fetch fresh gists from GitHub, swap them into the in-memory cache, persist.
export const refresh = async () => {
	const { gists, etag } = await getGists();
	_gistsETag = etag;
	_gists.clear();
	gists.forEach((value, key) => _gists.set(key, value));
	saveToDisk();
};

// ---------- GitHub freshness tracking (HEAD + ETag) ----------

// At most one GitHub check per CHECK_INTERVAL, shared by concurrent requests
const CHECK_INTERVAL = 60 * 1000;
let lastCheck = 0;
let inFlight = null;

const doCheck = async () => {
	// If-None-Match lets GitHub answer 304, which is free (does not count against the rate limit)
	const { ok, status, etag } = await headGists(_gistsETag);

	if (status === 304) {
		// unchanged since last fetch
	} else if (ok) {
		if (etag !== _gistsETag) {
			await refresh();
		}
	} else {
		console.warn(`GitHub API check failed (${status}), serving cached gists`);
	}
};

export const check = async (req, res, next) => {
	// Memory miss: fall back to the file-backed cache layer
	loadFromDisk();

	// Stale-while-revalidate: with a warm cache, serve the cached gists immediately
	// and let the refresh run in the background instead of blocking the request
	const hasCache = _gists.size > 0;

	if (Date.now() - lastCheck < CHECK_INTERVAL && !inFlight) {
		// checked recently; serve from cache
	} else if (inFlight) {
		// a check is already running; share it rather than firing a parallel request
		if (!hasCache) {
			await inFlight;
		}
	} else {
		lastCheck = Date.now();
		inFlight = doCheck().catch((err) => {
			console.warn(`Gist refresh failed, serving cached gists: ${err.message}`);
		}).finally(() => {
			inFlight = null;
		});
		if (!hasCache) {
			await inFlight;
		}
	}

	next();
};