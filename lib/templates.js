import fs from 'fs/promises';
import path from 'path';

const IMPORT_RE = /<!--\s*IMPORT\s+([\w/-]+\.tpl)\s*-->/;

// Resolve `<!-- IMPORT partial.tpl -->` markers by inlining the partial's contents
// before benchpress precompiles the template. Mirrors NodeBB's
// Templates.processImports (src/meta/templates.js): benchpress has no native
// partial include, so includes are resolved at build time. Partials may import
// other partials; import cycles are rejected, but the same partial may be
// imported repeatedly.
export async function processImports(viewsDir, templatePath, source, stack = []) {
	const match = source.match(IMPORT_RE);
	if (!match) {
		return source;
	}

	const partial = match[1];
	if (partial === templatePath || stack.includes(partial)) {
		throw new Error(`[templates] Import cycle: ${templatePath} -> ${[...stack, partial].join(' -> ')}`);
	}

	let partialSource;
	try {
		partialSource = await fs.readFile(path.join(viewsDir, partial), 'utf8');
	} catch (err) {
		console.warn(`[templates] Partial not loaded: ${partial} (imported by ${templatePath})`);
		return processImports(viewsDir, templatePath, source.replace(IMPORT_RE, ''), stack);
	}

	// Resolve the partial's own imports first, then inline the result
	const resolved = await processImports(viewsDir, templatePath, partialSource, [...stack, partial]);
	return processImports(viewsDir, templatePath, source.replace(IMPORT_RE, () => resolved), stack);
}