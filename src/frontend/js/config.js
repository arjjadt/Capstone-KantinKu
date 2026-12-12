const API_BASE_URL = '/api';
const ASSET_BASE_URL = API_BASE_URL.replace(/\/api\/?$/, '');

function resolveAssetUrl(url) {
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  return `${ASSET_BASE_URL}${url.startsWith('/') ? url : `/${url}`}`;
}
