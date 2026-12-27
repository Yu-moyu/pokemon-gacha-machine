import * as THREE from 'three';

// This exported closed mesh has inward winding (negative signed volume).
// Repair the actual surface, rather than hiding it with an overlapping cover.
export function repairPokedexDpad(model) {
  model.traverse(object => {
    if (!object.isMesh || object.name.toLowerCase().replace(/[^a-z]/g, '') !== 'whitedirectionalcross') return;
    const geometry = object.geometry.clone();
    const positions = geometry.attributes.position;
    const indices = geometry.index;
    if (!indices) return;
    let volume = 0;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0; i < indices.count; i += 3) {
      a.fromBufferAttribute(positions, indices.getX(i));
      b.fromBufferAttribute(positions, indices.getX(i + 1));
      c.fromBufferAttribute(positions, indices.getX(i + 2));
      volume += a.dot(b.cross(c)) / 6;
    }
    if (volume >= 0) { geometry.dispose(); return; }
    for (let i = 0; i < indices.count; i += 3) {
      const second = indices.getX(i + 1);
      indices.setX(i + 1, indices.getX(i + 2));
      indices.setX(i + 2, second);
    }
    indices.needsUpdate = true;
    const normals = geometry.attributes.normal;
    for (let i = 0; i < normals.count; i++) normals.setXYZ(i, -normals.getX(i), -normals.getY(i), -normals.getZ(i));
    normals.needsUpdate = true;
    object.geometry = geometry;
    object.material = object.material.clone();
    object.material.side = THREE.FrontSide;
    object.material.needsUpdate = true;
  });
}
