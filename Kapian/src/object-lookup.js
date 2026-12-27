export const normalizeName = (name = '') => name.toLowerCase().replace(/[^a-z0-9]/g, '');

export function findByKey(root, key) {
  const normalized = normalizeName(key);
  let result;
  root.traverse((object) => {
    if (!result && normalizeName(object.name).includes(normalized)) result = object;
  });
  return result;
}
