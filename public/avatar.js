/** Layered portrait. Each slot is an item id. "none" and "plain" are the starter, with nothing worn. */

export const SLOTS = ["skin", "hair", "hairColor", "eyes", "shirt", "accessory"];

export const CATALOG = {
  skin: [
    { id: "sand", label: "Sand", fill: "#f0d0b4", shade: "#d7b394" },
    { id: "honey", label: "Honey", fill: "#d9a074", shade: "#b87d52" },
    { id: "clay", label: "Clay", fill: "#b57652", shade: "#8d5738" },
    { id: "deep", label: "Deep", fill: "#7a4e3a", shade: "#5c3829" },
  ],
  hair: [
    { id: "none", label: "None" },
    { id: "crop", label: "Crop" },
    { id: "bob", label: "Bob" },
    { id: "bun", label: "Bun" },
    { id: "waves", label: "Waves" },
  ],
  hairColor: [
    { id: "ink", label: "Ink", fill: "#1c1917" },
    { id: "brown", label: "Brown", fill: "#5c3b2e" },
    { id: "amber", label: "Amber", fill: "#c4893a" },
    { id: "wine", label: "Wine", fill: "#6e3040" },
  ],
  eyes: [
    { id: "calm", label: "Calm" },
    { id: "bright", label: "Bright" },
    { id: "heavy", label: "Heavy" },
  ],
  shirt: [
    { id: "plain", label: "Plain", fill: "#2c2824" },
    { id: "ivory", label: "Ivory", fill: "#efe6d6" },
    { id: "forest", label: "Forest", fill: "#1e4a38" },
    { id: "wine", label: "Wine", fill: "#6e2e32" },
    { id: "gold", label: "Gold", fill: "#c6a15b" },
  ],
  accessory: [
    { id: "none", label: "None" },
    { id: "glasses", label: "Glasses" },
    { id: "hoops", label: "Hoops" },
    { id: "cap", label: "Cap" },
    { id: "crown-gold", label: "Gold Crown", reward: "1st" },
    { id: "crown-silver", label: "Silver Crown", reward: "2nd" },
    { id: "crown-bronze", label: "Bronze Crown", reward: "3rd" },
    { id: "crown-diamond", label: "Diamond Crown", reward: "4th–7th" },
    { id: "crown-emerald", label: "Emerald Crown", reward: "8th–10th" },
  ],
};

export function plainAvatar() {
  return {
    skin: "sand",
    hair: "none",
    hairColor: "ink",
    eyes: "calm",
    shirt: "plain",
    accessory: "none",
  };
}

function byId(list, id) {
  return list.find((item) => item.id === id) || list[0];
}

export function sanitizeAvatar(value) {
  const avatar = plainAvatar();
  if (!value || typeof value !== "object") return avatar;
  for (const slot of SLOTS) {
    if (CATALOG[slot].some((item) => item.id === value[slot])) avatar[slot] = value[slot];
  }
  return avatar;
}

export function sameAvatar(a, b) {
  return SLOTS.every((slot) => a[slot] === b[slot]);
}

function pick(list, rng) {
  return list[Math.floor(rng() * list.length)].id;
}

export function randomAvatar(rng = Math.random) {
  return sanitizeAvatar({
    skin: pick(CATALOG.skin, rng),
    hair: pick(CATALOG.hair.filter((item) => item.id !== "none"), rng),
    hairColor: pick(CATALOG.hairColor, rng),
    eyes: pick(CATALOG.eyes, rng),
    shirt: pick(CATALOG.shirt, rng),
    accessory: pick(CATALOG.accessory.filter((item) => !item.reward), rng),
  });
}

function hairBack(style, color) {
  if (style === "bob") {
    return `<path d="M15 44 C12 72 22 82 40 82 C58 82 68 72 65 44 C64 26 54 18 40 18 C26 18 16 26 15 44Z" fill="${color}"/>`;
  }
  if (style === "waves") {
    return `<path d="M16 40 C10 48 15 56 11 66 C9 74 18 82 28 82 H52 C62 82 71 74 69 66 C65 56 70 48 64 40 C64 24 54 17 40 17 C26 17 16 24 16 40Z" fill="${color}"/>`;
  }
  return "";
}

function hairFront(style, color) {
  if (style === "none") return "";
  if (style === "crop") {
    return `<path d="M18 42 C18 22 62 22 62 42 C54 31 26 31 18 42Z" fill="${color}"/>`;
  }
  if (style === "bun") {
    return `<circle cx="40" cy="18" r="8" fill="${color}"/><path d="M18 42 C18 22 62 22 62 42 C53 31 27 31 18 42Z" fill="${color}"/>`;
  }
  if (style === "waves") {
    return `<path d="M17 42 C17 20 63 20 63 42 C57 35 50 32 42 34 C34 36 25 32 17 42Z" fill="${color}"/>`;
  }
  return `<path d="M17 42 C17 20 63 20 63 42 C54 31 26 31 17 42Z" fill="${color}"/>`;
}

function faceMarkup(eyes) {
  if (eyes === "bright") {
    return `<ellipse cx="32" cy="46" rx="3.2" ry="3.4" fill="#1c1917"/><ellipse cx="48" cy="46" rx="3.2" ry="3.4" fill="#1c1917"/><circle cx="33.2" cy="45" r="0.9" fill="#f7f1e6"/><circle cx="49.2" cy="45" r="0.9" fill="#f7f1e6"/><path d="M34 56 Q40 60 46 56" fill="none" stroke="#7a4e45" stroke-width="1.4" stroke-linecap="round"/>`;
  }
  if (eyes === "heavy") {
    return `<path d="M27 45 H37" stroke="#1c1917" stroke-width="2" stroke-linecap="round"/><path d="M43 45 H53" stroke="#1c1917" stroke-width="2" stroke-linecap="round"/><path d="M35 57 H45" stroke="#7a4e45" stroke-width="1.4" stroke-linecap="round"/>`;
  }
  return `<circle cx="32" cy="46" r="1.7" fill="#1c1917"/><circle cx="48" cy="46" r="1.7" fill="#1c1917"/><path d="M36 56 H44" stroke="#8a6258" stroke-width="1.3" stroke-linecap="round"/>`;
}

function accessoryMarkup(id) {
  if (id === "glasses") {
    return `<g fill="none" stroke="#1c1917" stroke-width="1.7"><circle cx="32" cy="46" r="6.2"/><circle cx="48" cy="46" r="6.2"/><path d="M38 46 H42" stroke-linecap="round"/></g>`;
  }
  if (id === "hoops") {
    return `<circle cx="17" cy="52" r="4.2" fill="none" stroke="#e0c48a" stroke-width="1.6"/><circle cx="63" cy="52" r="4.2" fill="none" stroke="#e0c48a" stroke-width="1.6"/>`;
  }
  if (id === "cap") {
    return `<path d="M16 40 C18 22 62 22 64 40 C52 32 28 32 16 40Z" fill="#1c1917"/><path d="M12 40 H68" stroke="#1c1917" stroke-width="4" stroke-linecap="round"/><path d="M18 40 H52" stroke="#e0c48a" stroke-width="1.4" stroke-linecap="round"/>`;
  }
  const crowns = {
    "crown-gold": { fill: "#f0c659", rim: "#a9771f", gem: "#fff3c4" },
    "crown-silver": { fill: "#dfe6ee", rim: "#8694a6", gem: "#ffffff" },
    "crown-bronze": { fill: "#d48f5c", rim: "#8c4e24", gem: "#f6d4b3" },
    "crown-diamond": { fill: "#b9ebff", rim: "#4fa3d1", gem: "#ffffff" },
    "crown-emerald": { fill: "#4ad689", rim: "#187042", gem: "#c8ffdf" },
  };
  if (crowns[id]) {
    const { fill, rim, gem } = crowns[id];
    return `<g><path d="M22 28 L25 14 L34 21 L40 11 L46 21 L55 14 L58 28 Z" fill="${fill}" stroke="${rim}" stroke-width="1.3" stroke-linejoin="round"/><rect x="22" y="26" width="36" height="4.5" rx="2" fill="${fill}" stroke="${rim}" stroke-width="1.2"/><circle cx="40" cy="23.5" r="2.2" fill="${gem}"/><circle cx="29.5" cy="24.5" r="1.4" fill="${gem}"/><circle cx="50.5" cy="24.5" r="1.4" fill="${gem}"/></g>`;
  }
  return "";
}

export function avatarMarkup(avatar) {
  const look = sanitizeAvatar(avatar);
  const skin = byId(CATALOG.skin, look.skin);
  const color = byId(CATALOG.hairColor, look.hairColor).fill;
  const shirt = byId(CATALOG.shirt, look.shirt).fill;
  const brows = look.hair === "none" ? skin.shade : color;
  const cap = look.accessory === "cap" ? accessoryMarkup("cap") : "";
  const worn = look.accessory === "cap" ? "" : accessoryMarkup(look.accessory);
  return `<svg viewBox="2 8 76 80" aria-hidden="true">
    ${hairBack(look.hair, color)}
    <path d="M10 84 C12 66 22 60 40 60 C58 60 68 66 70 84 L70 92 H10Z" fill="${shirt}"/>
    <path d="M34 58 H46 V70 Q40 74 34 70Z" fill="${skin.fill}"/>
    <ellipse cx="16" cy="48" rx="5" ry="7" fill="${skin.shade}"/>
    <ellipse cx="64" cy="48" rx="5" ry="7" fill="${skin.shade}"/>
    <ellipse cx="40" cy="46" rx="22" ry="24" fill="${skin.fill}"/>
    ${hairFront(look.hair, color)}
    ${look.accessory !== "cap" ? `<path d="M24 38 Q32 34 36 38" fill="none" stroke="${brows}" stroke-width="1.4" stroke-linecap="round"/>
    <path d="M44 38 Q50 34 56 38" fill="none" stroke="${brows}" stroke-width="1.4" stroke-linecap="round"/>` : ""}
    ${cap}
    <path d="M40 44 V52" stroke="${skin.shade}" stroke-width="1.3" stroke-linecap="round"/>
    ${faceMarkup(look.eyes)}
    ${worn}
  </svg>`;
}
