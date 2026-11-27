// Pen tips, drawn nib-up and filling the box. Everything else on the toolbar uses the
// host's icon set.

import type { PenId } from '../ink/pens';
import type { SvgShape } from './dom';

const BARREL = 'M8 18.3h8V21a1.2 1.2 0 0 1-1.2 1.2H9.2A1.2 1.2 0 0 1 8 21z';

export const PEN_ICONS: Record<PenId, readonly SvgShape[]> = {
	ballpoint: [
		{ d: 'M8.6 10.6 10.9 2.9a1.15 1.15 0 0 1 2.2 0l2.3 7.7z' },
		{ d: 'M7.6 12h8.8V21a1.2 1.2 0 0 1-1.2 1.2H8.8A1.2 1.2 0 0 1 7.6 21z' },
	],
	fountain: [
		{ d: 'M12 1.4c.7 0 1.1.5 1.4 1.2l3.9 8c.9 2.5.3 4.8-1.5 6.4H8.2c-1.8-1.6-2.4-3.9-1.5-6.4l3.9-8c.3-.7.7-1.2 1.4-1.2z' },
		{ d: 'M12 3.4v6.4', cut: true },
		{ d: 'M12 9.9a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5z', cut: true },
		{ d: BARREL },
	],
	calligraphy: [
		{ d: 'M6.2 5.2 17.8 1.8v8.6c0 2.5-.6 4.7-2 6.6H8.2c-1.4-1.9-2-4.1-2-6.6z' },
		{ d: 'M12 4.4v6.6', cut: true },
		{ d: BARREL },
	],
};
