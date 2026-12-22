/** What is underfoot. The loaded city plugs itself in here; walkers and vehicles only ask. */
export const terrain = {
  /** Height of the surface. */
  height: (_x: number, _z: number): number => 0.03,
  /** Can one stand or drive here? Not in rivers, the sea or off the map. */
  open: (_x: number, _z: number): boolean => true,
};
