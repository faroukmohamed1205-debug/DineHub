import { test, equal } from './harness';
import { dishImage } from '../dish-image';
test('use labeled samples only for matching dishes without a real photo', () => {
  equal(dishImage('Turkish Coffee').sample, true, 'coffee');
  equal(dishImage('Turkish Coffee', 'https://example.org/own.jpg').sample, false, 'venue wins');
  equal(dishImage('Tea').uri, undefined, 'no unrelated photo');
});
