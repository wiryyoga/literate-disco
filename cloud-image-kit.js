'use strict';
// Missing labels are definitive for this immutable ID. Invalid metadata is retryable.
function parseImageKit(id, json) {
  try {
    const [image] = JSON.parse(json);
    if (image?.Id !== id) return null;
    return { id, buildKit: image.Config?.Labels?.['com.premier.buildkit'] === 'win64-v1' };
  } catch { return null; }
}
module.exports = {parseImageKit};
