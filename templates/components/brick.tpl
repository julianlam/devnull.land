<!-- Brick tile (40x40), anchored at the top-left.
	Orange face, tan highlight on top, black mortar: 2px top/bottom edges,
	2px horizontal mortar rows, and vertical mortar that alternates phase per
	row (rows 1 & 3: half-tile bricks, rows 2 & 4: offset half a brick). -->
<g>
	<rect x="0" y="0" width="40" height="40" fill="#de5310"/>
	<rect x="0" y="2" width="40" height="2" fill="#fbd3ab"/>
	<g fill="#000000">
		<!-- top and bottom edges (2px minimum pixel) -->
		<rect x="0" y="0" width="40" height="2"/>
		<rect x="0" y="38" width="40" height="2"/>
		<!-- horizontal mortar (2px) -->
		<rect x="0" y="10" width="40" height="2"/>
		<rect x="0" y="20" width="40" height="2"/>
		<rect x="0" y="29" width="40" height="2"/>
		<!-- rows 1 & 3: half-tile bricks, mortar at centre and right seam (no left edge, so side-by-side bricks seam cleanly) -->
		<rect x="19" y="4" width="2" height="6"/>
		<rect x="38" y="4" width="2" height="6"/>
		<rect x="19" y="22" width="2" height="7"/>
		<rect x="38" y="22" width="2" height="7"/>
		<!-- rows 2 & 4: bricks offset half a brick, mortar at quarters (no edges, bricks straddle the seam) -->
		<rect x="9" y="12" width="2" height="8"/>
		<rect x="29" y="12" width="2" height="8"/>
		<rect x="9" y="31" width="2" height="7"/>
		<rect x="29" y="31" width="2" height="7"/>
	</g>
</g>