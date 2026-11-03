// Generado por scripts/gen-icon-sets.ts. No editar a mano.
// lucide: lucide-react 1.62.0 (Eric Fennis, ISC) · LICENSE-lucide.txt
// material: @material-symbols/svg-400 0.48.0 (Google LLC, Apache-2.0) · LICENSE-material-symbols.txt
// phosphor: @phosphor-icons/core 2.1.1 (Tobias Fried, MIT) · LICENSE-phosphor.txt
// Único módulo de iconsets/ que importan los demás; los fragmentos y catálogos solo con import().
import type { IconSetId } from "../../model/types.ts";

export const ICON_SHARDS: Readonly<Record<IconSetId, { version: string; first: readonly string[]; load: readonly (() => Promise<{ DATA: string }>)[] }>> = {
  lucide: {
    version: "1.62.0",
    first: ["a-arrow-down", "can", "eye-dashed", "hourglass-cog", "package-minus", "shield-lock", "unfold-vertical"],
    load: [
      () => import("./lucide.00.gen.ts"),
      () => import("./lucide.01.gen.ts"),
      () => import("./lucide.02.gen.ts"),
      () => import("./lucide.03.gen.ts"),
      () => import("./lucide.04.gen.ts"),
      () => import("./lucide.05.gen.ts"),
      () => import("./lucide.06.gen.ts"),
    ],
  },
  material: {
    version: "0.48.0",
    first: ["10k", "add_photo_alternate", "apps_outage", "background_replace", "bluetooth_drive", "cake_add", "chalet", "compare_arrows", "dashboard_2_add", "directions_alt_off", "ear_sound", "expand_circle_down", "filter_alt", "format_letter_spacing_2", "globe_2_question", "hdr_auto_select", "hub", "keyboard_off", "local_fire_department", "media_output_off", "mobiledata_arrows", "near_me_disabled", "no_crash", "pageless", "phishing", "privacy", "replay_30", "screenshot_frame", "settings_phone", "skull", "sports_esports", "swap_vertical_circle", "thermometer_add", "transition_fade", "videocam_off", "wb_auto"],
    load: [
      () => import("./material.00.gen.ts"),
      () => import("./material.01.gen.ts"),
      () => import("./material.02.gen.ts"),
      () => import("./material.03.gen.ts"),
      () => import("./material.04.gen.ts"),
      () => import("./material.05.gen.ts"),
      () => import("./material.06.gen.ts"),
      () => import("./material.07.gen.ts"),
      () => import("./material.08.gen.ts"),
      () => import("./material.09.gen.ts"),
      () => import("./material.10.gen.ts"),
      () => import("./material.11.gen.ts"),
      () => import("./material.12.gen.ts"),
      () => import("./material.13.gen.ts"),
      () => import("./material.14.gen.ts"),
      () => import("./material.15.gen.ts"),
      () => import("./material.16.gen.ts"),
      () => import("./material.17.gen.ts"),
      () => import("./material.18.gen.ts"),
      () => import("./material.19.gen.ts"),
      () => import("./material.20.gen.ts"),
      () => import("./material.21.gen.ts"),
      () => import("./material.22.gen.ts"),
      () => import("./material.23.gen.ts"),
      () => import("./material.24.gen.ts"),
      () => import("./material.25.gen.ts"),
      () => import("./material.26.gen.ts"),
      () => import("./material.27.gen.ts"),
      () => import("./material.28.gen.ts"),
      () => import("./material.29.gen.ts"),
      () => import("./material.30.gen.ts"),
      () => import("./material.31.gen.ts"),
      () => import("./material.32.gen.ts"),
      () => import("./material.33.gen.ts"),
      () => import("./material.34.gen.ts"),
      () => import("./material.35.gen.ts"),
    ],
  },
  phosphor: {
    version: "2.1.1",
    first: ["acorn", "balloon", "calendar", "cloud-fog", "dribbble-logo", "files", "globe-x", "intersect-three", "moon", "person-simple-run", "rocket", "sneaker-move", "text-superscript", "warning-diamond"],
    load: [
      () => import("./phosphor.00.gen.ts"),
      () => import("./phosphor.01.gen.ts"),
      () => import("./phosphor.02.gen.ts"),
      () => import("./phosphor.03.gen.ts"),
      () => import("./phosphor.04.gen.ts"),
      () => import("./phosphor.05.gen.ts"),
      () => import("./phosphor.06.gen.ts"),
      () => import("./phosphor.07.gen.ts"),
      () => import("./phosphor.08.gen.ts"),
      () => import("./phosphor.09.gen.ts"),
      () => import("./phosphor.10.gen.ts"),
      () => import("./phosphor.11.gen.ts"),
      () => import("./phosphor.12.gen.ts"),
      () => import("./phosphor.13.gen.ts"),
    ],
  },
};

export const ICON_NAMES: Readonly<Record<"material" | "phosphor", () => Promise<{ NAMES: string }>>> = {
  material: () => import("./material.names.gen.ts"),
  phosphor: () => import("./phosphor.names.gen.ts"),
};
