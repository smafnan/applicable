import type { ComponentType } from "react";
import { LOOK_IDS, LOOK_NAMES, type LookId } from "@/lib/look";
import { Dispatch } from "./dispatch/Dispatch";
import { NightLine } from "./nightline/NightLine";
import { Orbit } from "./orbit/Orbit";
import { Plain } from "./Plain";
import { Readout } from "./readout/Readout";
import type { LookProps } from "./shared";

export interface Look {
  id: LookId;
  name: string;
  component: ComponentType<LookProps>;
}

const SCREENS: Record<LookId, ComponentType<LookProps>> = {
  orbit: Orbit,
  dispatch: Dispatch,
  nightline: NightLine,
  readout: Readout,
  plain: Plain,
};

/** The app's looks (src/lib/look.ts), each with its own tracker screen, in the switch's order. */
export const LOOKS: readonly Look[] = LOOK_IDS.map((id) => ({ id, name: LOOK_NAMES[id], component: SCREENS[id] }));

export const lookById = (id: string | null | undefined): Look | undefined => LOOKS.find((look) => look.id === id);
