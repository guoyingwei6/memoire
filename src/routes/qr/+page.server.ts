import { toString as toQrString } from 'qrcode';
import type { PageServerLoad } from './$types';
import { config } from '../../../moire.config';

export const load: PageServerLoad = async () => {
  const target = `${config.url}/`;
  const svg = await toQrString(target, {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 2,
    color: { dark: '#000000', light: '#ffffff' }
  });
  const image = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

  return {
    canonical: `${config.url}/qr/`,
    image,
    target
  };
};
