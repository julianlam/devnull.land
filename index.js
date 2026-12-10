// Load environment variables from .env before any module reads process.env
import 'dotenv/config';

import express from 'express';
import benchpress from 'benchpressjs';
import path, { dirname } from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { SitemapStream, streamToPromise } from 'sitemap';
import { Readable } from 'stream';

import { _gists, check, loadFromDisk, refresh } from './lib/cache.js';
import { getComments } from './lib/comments.js';
import { enabled as aboutEnabled, getAbout } from './lib/about.js';
import { processImports } from './lib/templates.js';
import { processRender } from './lib/middleware.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fsPromises = fs.promises;

const app = express();
const port = 3000;
const PER_PAGE = 20;

// Last-resort safety net: log and keep serving rather than crashing the process
process.on('unhandledRejection', (err) => {
	console.error('Unhandled rejection:', err);
});
process.on('uncaughtException', (err) => {
	console.error('Uncaught exception:', err);
});

// Express 4 does not forward rejections from async handlers to the error middleware
const asyncHandler = fn => (req, res, next) => {
	fn(req, res, next).catch(next);
};

// Precompile templates. `<!-- IMPORT partial.tpl -->` markers are resolved
// (partial contents inlined) before precompilation; see lib/templates.js.
const viewsDir = path.join(__dirname, 'templates');
try {
	await Promise.all(['header', 'footer', 'index', 'post', 'about', '404'].map(async (tpl) => {
		const template = await fsPromises.readFile(path.join(viewsDir, `${tpl}.tpl`), 'utf8');
		const resolved = await processImports(viewsDir, `${tpl}.tpl`, template);
		const precompiled = await benchpress.precompile(resolved, { filename: `${tpl}.tpl` });
		await fsPromises.writeFile(path.join(viewsDir, 'build', `${tpl}.jst`), precompiled);
	}));
} catch (err) {
	console.error('Template precompilation failed:', err);
	process.exit(1);
}

// Views engine
app.engine('jst', benchpress.__express);
app.set('view engine', 'jst');
app.set('views', path.join(viewsDir, 'build'));

app.use(processRender);

const resumePath = path.join(__dirname, 'assets', 'resume.pdf');

// Header navigation: which items appear depends on runtime state (about gist configured,
// resume present), so positions are computed here rather than hardcoded in the template.
// Items are centred within the 960-wide banner viewBox and spaced ~25px apart (edge to edge).
// Label widths are approximated at 11px per character (Press Start 2P at 10px + 1px letter-spacing).
// Blog/About are marked active when the current path matches their href; active items are
// drawn in the same gold as the banner's coins (#fbd000).
const NAV_CENTER_X = 480;
const NAV_GAP = 25;
const NAV_CHAR_WIDTH = 11;
const NAV_FILL = '#ffffff';
const NAV_ACTIVE_FILL = '#fbd000';

const buildNavItems = (showAbout, hasResume, currentPath) => {
	const items = [{ label: 'Blog', href: '/', target: '_self', rel: '', active: currentPath === '/' }];
	if (showAbout) {
		items.push({ label: 'About', href: '/about', target: '_self', rel: '', active: currentPath === '/about' });
	}
	items.push({ label: 'GitHub', href: `https://github.com/${process.env.GITHUB_USERNAME || 'julianlam'}`, target: '_blank', rel: 'noopener' });
	if (hasResume) {
		items.push({ label: 'Hire me!', href: '/assets/resume.pdf', target: '_self', rel: '' });
	}

	const widths = items.map(item => item.label.length * NAV_CHAR_WIDTH);
	const totalWidth = widths.reduce((sum, width) => sum + width, 0) + (NAV_GAP * (items.length - 1));
	let cursor = NAV_CENTER_X - (totalWidth / 2);
	items.forEach((item, index) => {
		item.x = Math.round(cursor + (widths[index] / 2));
		item.fill = item.active ? NAV_ACTIVE_FILL : NAV_FILL;
		cursor += widths[index] + NAV_GAP;
	});

	return items;
};

// Expose the header nav (with computed x positions) to templates
app.use((req, res, next) => {
	res.locals.navItems = buildNavItems(aboutEnabled(), fs.existsSync(resumePath), req.path);
	next();
});

loadFromDisk();
if (_gists.size === 0) {
	// Start with an empty cache if the initial fetch fails; `check` refreshes on the first request
	await refresh().catch((err) => {
		console.error(`Initial gist fetch failed, starting with empty cache: ${err.message}`);
	});
}

app.get('/', check, asyncHandler(async (req, res) => {
	const gists = [];
	for (const [filename, gist] of _gists) {
		gist.url = filename.slice(0, -3);
		gists.push(gist);
	}

	gists.sort((a, b) => b.timestamp - a.timestamp);

	const totalPages = Math.max(1, Math.ceil(gists.length / PER_PAGE));
	let page = parseInt(req.query.page, 10) || 1;
	page = Math.min(Math.max(1, page), totalPages);

	res.render('index', {
		gists: gists.slice((page - 1) * PER_PAGE, page * PER_PAGE),
		page,
		totalPages,
		showPagination: totalPages > 1,
		hasPrev: page > 1,
		hasNext: page < totalPages,
		prevPage: page - 1,
		nextPage: page + 1,
	});
}));

app.get('/sitemap.xml', check, asyncHandler(async (req, res) => {
	const gists = [];
	for (const [filename, gist] of _gists) {
		gist.url = filename.slice(0, -3);
		gists.push(gist);
	}

	const links = gists.map((gist) => {
		return {
			url: `/${gist.name.slice(0, -3)}`,
			changefreq: 'monthly',
			priority: 0.75,
		};
	});
	links.unshift({
		url: '/',
		changefreq: 'weekly',
		priority: 1,
	});

	// Create a stream to write to
	const stream = new SitemapStream({ hostname: process.env.BASE_URL || 'https://devnull.land' });

	// Return a promise that resolves with your XML string
	const xml = (await streamToPromise(Readable.from(links).pipe(stream))).toString();

	res.type('xml').send(xml);
}));

app.get('/about', asyncHandler(async (req, res, next) => {
	if (!aboutEnabled()) {
		// no about gist configured; fall through to the 404
		return next();
	}

	const aboutHtml = await getAbout();
	res.render('about', { title: 'About', aboutHtml });
}));

// Serve the resume from assets/, if present (linked from the "Hire me!" nav item).
// Content-Disposition forces a download, so the link needs no `download` attribute.
app.get('/assets/resume.pdf', asyncHandler(async (req, res, next) => {
	if (!fs.existsSync(resumePath)) {
		return next();
	}
	res.sendFile(resumePath, { headers: { 'Content-Disposition': 'attachment; filename="resume.pdf"' } });
}));

app.get('/:title', check, asyncHandler(async (req, res, next) => {
	if (_gists.has(`${req.params.title}.md`)) {
		const gist = _gists.get(`${req.params.title}.md`);
		// Comments are cached per gist id; a null result (fetch failed, no cache)
		// renders the post without comments rather than failing the page
		gist.commentList = gist.comments ? await getComments(gist) : [];
		return res.render('post', gist);
	}

	next();
}));

app.use(asyncHandler(async (req, res) => {
	res.status(404).render('404');
}));

// Central error handler
app.use((err, req, res, next) => {
	console.error(err);
	if (res.headersSent) {
		return next(err);
	}
	res.status(500).send('Internal Server Error');
});

app.listen(port, () => {
	console.log(`Listening on port ${port}`);
}).on('error', (err) => {
	console.error('Failed to start server:', err);
	process.exit(1);
});
