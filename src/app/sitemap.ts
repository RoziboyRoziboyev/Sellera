import type { MetadataRoute } from "next";
import { SITE_CONFIG } from "@/config/site";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE_CONFIG.siteUrl}/` },
    { url: `${SITE_CONFIG.siteUrl}/oferta` },
    { url: `${SITE_CONFIG.siteUrl}/maxfiylik` },
  ];
}
