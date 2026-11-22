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
    radius: 10.20,
    inclination: 0.72,
    phase: 2.39,
    size: 0.192,
  },
  {
    id: "linkedin",
    name: "LinkedIn",
    href: "https://www.linkedin.com/in/gerohillebrandt/",
    shape: "beacon",
    radius: 9.40,
    inclination: 0.80,
    phase: 0.83,
    size: 0.194,
  },
  {
    id: "archive",
    name: "Archives",
    href: archivePath,
    shape: "compute",
    radius: 9.81,
    inclination: 0.90,
    phase: 4.36,
    size: 0.245,
  },
];
