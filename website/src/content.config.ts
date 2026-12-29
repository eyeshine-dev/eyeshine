import { defineCollection } from "astro:content";
import { docsLoader, i18nLoader } from "@astrojs/starlight/loaders";
import { docsSchema, i18nSchema } from "@astrojs/starlight/schema";
import { z } from "astro/zod";

export const collections = {
  docs: defineCollection({ loader: docsLoader(), schema: docsSchema() }),
  i18n: defineCollection({
    loader: i18nLoader(),
    schema: i18nSchema({
      extend: z.object({
        "eyeshine.madeBy": z.string().optional(),
        "eyeshine.license": z.string().optional(),
        "eyeshine.enlarge": z.string().optional(),
        "eyeshine.close": z.string().optional(),
        "eyeshine.step": z.string().optional(),
        "eyeshine.rank.kitten": z.string().optional(),
        "eyeshine.rank.mouser": z.string().optional(),
        "eyeshine.rank.zen": z.string().optional(),
        "eyeshine.rank.lynx": z.string().optional(),
        "eyeshine.rank.panther": z.string().optional(),
        "eyeshine.rank.tiger": z.string().optional(),
      }),
    }),
  }),
};
