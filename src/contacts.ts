import { archivePath } from "./archive-index";

export interface Contact {
  id: string;
  name: string;
  href: string;
  size: number;
}

export interface OrbitalContact extends Contact {
  shape: "relay" | "beacon" | "compute";
  radius: number;
  inclination: number;
  phase: number;
}

export const hologramColor = "#ffae76";

export const cometContact: Contact = {
  id: "contact",
  name: "Messenger",
  href: "mailto:gero.hillebrandt@pm.me",
  size: .19,
};

export const contacts: readonly OrbitalContact[] = [
  {
    id: "github",
    name: "GitHub",
    href: "https://github.com/ghillb",
    shape: "relay",
    radius: 8.65,
    inclination: 0.685,
    phase: 2.39,
    size: 0.192,
  },
  {
    id: "linkedin",
    name: "LinkedIn",
    href: "https://www.linkedin.com/in/gerohillebrandt/",
    shape: "beacon",
    radius: 10.10,
    inclination: 0.786,
    phase: 0.83,
    size: 0.194,
  },
  {
    id: "archive",
    name: "Archives",
    href: archivePath,
    shape: "compute",
    radius: 12.90,
    inclination: 0.902,
    phase: 3.66,
    size: 0.245,
  },
];
