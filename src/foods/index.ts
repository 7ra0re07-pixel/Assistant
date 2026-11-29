import type { FoodDef } from './types';
import { dragonfruit } from './dragonfruit';
import { turkey } from './turkey';
import { watermelon } from './watermelon';
import { orange } from './orange';
import { apple } from './apple';
import { kiwi } from './kiwi';
import { pineapple } from './pineapple';

/** Register new foods here (one config file per food). */
export const FOODS: FoodDef[] = [dragonfruit, turkey, watermelon, orange, apple, kiwi, pineapple];

export function getFood(id: string): FoodDef {
  return FOODS.find((f) => f.id === id) ?? FOODS[0];
}
export type { FoodDef };
