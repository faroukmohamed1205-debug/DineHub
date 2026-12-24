import { equal, test } from './harness';
import { assetUrl } from '../asset-url';
test('restaurant media uses its serving origin and rejects invalid paths', () => {
  equal(assetUrl('/assets/golden-jewel.svg', 'http://localhost:8000/'), 'http://localhost:8000/assets/golden-jewel.svg', 'logo');
  equal(assetUrl('/menu/golden-jewel-mixed-grill.svg'), '/menu/golden-jewel-mixed-grill.svg', 'dish');
  equal(assetUrl('https://example.org/photo.jpg'), 'https://example.org/photo.jpg', 'hosted');
  for (const value of ['//evil.example', '/assets/../v1/me', 'javascript:alert(1)']) equal(assetUrl(value, 'https://example.org'), undefined, value);
});
