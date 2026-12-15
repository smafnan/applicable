import type { ComponentType } from "react";
import { Dispatch } from "./dispatch/Dispatch";
import { NightLine } from "./nightline/NightLine";
import { Orbit } from "./orbit/Orbit";
import { Plain } from "./Plain";
import { Readout } from "./readout/Readout";
import type { LookProps } from "./shared";

export interface Look {
  id: string;
  name: string;
  component: ComponentType<LookProps>;
}

/** The looks the tracker can wear, in the order the chooser shows them. The first is the default. */
export const LOOKS: readonly Look[] = [
  { id: "orbit", name: "Orbit", component: Orbit },
  { id: "dispatch", name: "Dispatch", component: Dispatch },
  { id: "nightline", name: "Night Line", component: NightLine },
  { id: "readout", name: "Readout", component: Readout },
  { id: "plain", name: "Plain", component: Plain },
];

export const lookById = (id: string | null | undefined): Look | undefined => LOOKS.find((look) => look.id === id);
