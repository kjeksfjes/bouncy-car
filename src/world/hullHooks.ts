import RAPIER from '@dimforge/rapier3d-compat';

/**
 * A car's lower body is two boxes (see Car.groundCollider): its `ground` box meets only the
 * terrain's meshes, its `sunk` box, drawn sunk into sand or snow, everything but them. Both kinds
 * are kept here by collider handle, as the hooks can't ask the world anything while it steps.
 */
export const hullRoles = new Map<number, 'ground' | 'sunk'>();
export const terrainMeshes = new Set<number>();

/**
 * The physics hooks to step the world with (`world.step(events, HULL_HOOKS)`): they keep each
 * car's ground box to the terrain and its sunk box off it. Asked only about pairs with one of
 * those boxes in.
 */
export const HULL_HOOKS: RAPIER.PhysicsHooks = {
  filterContactPair: (c1, c2) => (meets(hullRoles.get(c1), c2) && meets(hullRoles.get(c2), c1) ? RAPIER.SolverFlags.COMPUTE_IMPULSE : null),
  filterIntersectionPair: () => true,
};

function meets(role: 'ground' | 'sunk' | undefined, other: number): boolean {
  if (!role) return true;
  return terrainMeshes.has(other) === (role === 'ground');
}
