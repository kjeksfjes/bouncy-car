/**
 * The ground draws after the other solid things (which keep renderOrder 0), and a car's cabin lid
 * (see carModel) between them: the lid, drawn after the car, hides the ground under it, so where
 * a car sinks into snow or sand the ground doesn't show inside its cabin.
 */
export const CABIN_LID_ORDER = 0.5;
export const GROUND_ORDER = 1;
