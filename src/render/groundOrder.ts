/**
 * The ground draws after the other solid things (which keep renderOrder 0), and a car's lid
 * (see carModel) between them: the lid, drawn after the car, hides the ground under it, so where
 * the ground comes up through a car's floor (a crest between the wheels, deep snow or sand) it
 * doesn't show inside. CAR_MARK is what the car's solid parts leave in the stencil where they're
 * drawn: the lid works only there. The blur over its fan draws before the lid, which would hide it.
 */
export const CAR_MARK = 1;
export const FAN_BLUR_ORDER = 0.4;
export const CAR_LID_ORDER = 0.5;
export const GROUND_ORDER = 1;

/**
 * What lies see-through on the ground draws after everything solid, whatever its order, but among the
 * see-through things it counts: tracks in sand first, then fluid stains over them (a track pressed
 * across a stain doesn't paint it out), then what's in the air (0.5 and up).
 */
export const SAND_TRACKS_ORDER = 0;
export const STAINS_ORDER = 0.1;
