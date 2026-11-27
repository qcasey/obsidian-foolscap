// Pen tips, drawn nib-up. Everything else on the toolbar uses the host's icon set.

import type { PenId } from '../ink/pens';
import type { SvgShape } from './dom';

const BARREL = 'M9.4 16.6h5.2V21a1 1 0 0 1-1 1h-3.2a1 1 0 0 1-1-1z';

export const PEN_ICONS: Record<PenId, readonly SvgShape[]> = {
	ballpoint: [
		{ d: 'M10.1 10.4 11.3 3.9a.72.72 0 0 1 1.4 0l1.2 6.5z' },
		{ d: 'M9.4 11.6h5.2V21a1 1 0 0 1-1 1h-3.2a1 1 0 0 1-1-1z' },
	],
	fountain: [
		{ d: 'M12 2.2c.5 0 .8.4 1 .9l2.7 6.9c.6 1.9.2 3.9-1.1 5.4H9.4c-1.3-1.5-1.7-3.5-1.1-5.4L11 3.1c.2-.5.5-.9 1-.9z' },
		{ d: 'M12 3.4v6.2', cut: true },
		{ d: 'M12 9.6a1 1 0 1 0 0 2 1 1 0 0 0 0-2z', cut: true },
		{ d: BARREL },
	],
	calligraphy: [
		{ d: 'M7.8 4.6 16.2 2.4V10c0 2-.5 3.9-1.7 5.4H9.5C8.3 13.9 7.8 12 7.8 10z' },
		{ d: 'M12 4v6.4', cut: true },
		{ d: BARREL },
	],
};
