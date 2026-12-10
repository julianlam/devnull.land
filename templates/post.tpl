<main class="wrap">
	<article class="post">
		<header class="post-header">
			<h1>{./title}</h1>
			<p class="meta">
				<time datetime="{./created_at}">{./dateString}</time>
				{{{ if ./comments }}}
				&middot; <a href="{./gist_url}#comments">{./comments} comment(s)</a>
				{{{ end }}}
			</p>
		</header>
		{{./html}}
	</article>
	<section class="post-comments" id="comments">
		{{{ if ./commentList.length }}}
		<h2>Comments ({./commentList.length})</h2>
		{{{ else }}}
		<h2>Comments</h2>
		<p class="comment-empty">No comments yet.</p>
		{{{ end }}}
		{{{ each ./commentList }}}
		<article class="comment">
			<header class="comment-header">
				<img class="comment-avatar" src="{./avatar_url}" alt="{./login}" width="32" height="32" loading="lazy">
				<a class="comment-author" href="{./url}">{./login}</a>
				<time datetime="{./created_at}">{./dateString}</time>
			</header>
			<div class="comment-body">{{./html}}</div>
		</article>
		{{{ end }}}
		<p class="comment-cta">
			<a href="/">&larr; Back to all posts</a>
			<a href="{./gist_url}#comments" target="_blank" rel="noopener">Join the discussion on GitHub &rarr;</a>
		</p>
	</section>
</main>
