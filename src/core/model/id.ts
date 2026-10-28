const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

export function newId(taken: Set<string>, length = 6): string {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(length));
    let id = "";
    for (const b of bytes) id += ALPHABET[b % ALPHABET.length];
    if (!/^\d/.test(id) && !taken.has(id)) {
      taken.add(id);
      return id;
    }
  }
}

export function slugify(name: string): string {
  return (
    name
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "sin-titulo"
  );
}
