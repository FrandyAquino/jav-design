import type { JavNode } from "../../../model/types.ts";
import { ARC_ACCOUNT_PAGES } from "./account.ts";
import { ARC_AUTH_BLOCKS } from "./auth.ts";
import { ARC_BILLING_PAGES } from "./billing.ts";
import { ARC_COMMERCE_PAGES } from "./commerce.ts";
import { ARC_COMMUNITY_PAGES } from "./community.ts";
import { ARC_CONTENT_PAGES } from "./content.ts";
import { ARC_DEVELOPER_PAGES } from "./developer.ts";
import { ARC_SUPPORT_PAGES } from "./support.ts";

/** Bloques de páginas de Arc en dos grupos, cada uno por debajo del límite de nodos de un kit. */
export const ARC_PAGES_APP: Record<string, JavNode> = { ...ARC_AUTH_BLOCKS, ...ARC_ACCOUNT_PAGES, ...ARC_DEVELOPER_PAGES, ...ARC_BILLING_PAGES };
export const ARC_PAGES_SITE: Record<string, JavNode> = { ...ARC_COMMERCE_PAGES, ...ARC_CONTENT_PAGES, ...ARC_COMMUNITY_PAGES, ...ARC_SUPPORT_PAGES };
