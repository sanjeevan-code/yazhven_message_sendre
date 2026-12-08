import type { FastifyInstance } from "fastify";
import { prisma } from "@leadflow/database";
import { z } from "zod";
import {
  WebsiteStatusFilterSchema,
  buildWhatsAppCampaignWhere,
  isValidPhoneNumber,
  normalizePhoneForComparison
} from "../utils/whatsapp-filter.js";

const CategoriesQuerySchema = z.object({
  minLeadScore: z.coerce.number().int().min(0).max(100).default(0),
  websiteStatus: WebsiteStatusFilterSchema.default("all")
});

export async function categoriesRoutes(app: FastifyInstance): Promise<void> {
  app.get("/categories", async (request, reply) => {
    const query = CategoriesQuerySchema.parse(request.query ?? {});
    const eligibleWhere = {
      ...buildWhatsAppCampaignWhere(query.minLeadScore, query.websiteStatus),
      whatsappOptIn: true,
      phone: { not: null }
    };

    const [grouped, withoutWebsiteGrouped, categoryRows, eligibleBusinesses, suppressions] =
      await Promise.all([
        prisma.business.groupBy({
          by: ["category"],
          _count: { id: true },
          _avg: { leadScore: true, dataQualityScore: true },
          orderBy: { _count: { id: "desc" } }
        }),
        prisma.business.groupBy({
          by: ["category"],
          where: { hasWebsite: false },
          _count: { id: true }
        }),
        prisma.businessCategory.findMany({
          select: { id: true, name: true, slug: true }
        }),
        prisma.business.findMany({
          where: eligibleWhere as never,
          select: { id: true, category: true, categoryId: true, phone: true }
        }),
        prisma.suppression.findMany({
          where: { channel: "WHATSAPP" },
          select: { value: true }
        })
      ]);

    const suppressedRaw = new Set(suppressions.map((s) => s.value));
    const suppressedNormalized = new Set(
      suppressions.map((s) => normalizePhoneForComparison(s.value)).filter(Boolean)
    );
    const eligibleByCategoryId = new Map<string, number>();
    const eligibleByCategoryName = new Map<string, number>();

    for (const biz of eligibleBusinesses) {
      if (!isValidPhoneNumber(biz.phone)) continue;
      const normPhone = normalizePhoneForComparison(biz.phone);
      if (
        (biz.phone && suppressedRaw.has(biz.phone)) ||
        (normPhone && suppressedNormalized.has(normPhone))
      ) {
        continue;
      }
      if (biz.categoryId) {
        eligibleByCategoryId.set(
          biz.categoryId,
          (eligibleByCategoryId.get(biz.categoryId) ?? 0) + 1
        );
      } else {
        eligibleByCategoryName.set(
          biz.category,
          (eligibleByCategoryName.get(biz.category) ?? 0) + 1
        );
      }
    }

    const withoutWebsiteMap = new Map<string, number>();
    for (const row of withoutWebsiteGrouped) {
      withoutWebsiteMap.set(row.category, row._count.id);
    }

    const categoryIdByName = new Map<string, { id: string; slug: string }>();
    for (const row of categoryRows) {
      categoryIdByName.set(row.name, { id: row.id, slug: row.slug });
    }

    const categories = [];
    for (const item of grouped) {
      let meta = categoryIdByName.get(item.category);
      if (!meta) {
        const slug = item.category.toLowerCase().replace(/[^a-z0-9]+/g, "-");
        const created = await prisma.businessCategory.upsert({
          where: { slug },
          update: {},
          create: { name: item.category, slug }
        });
        meta = { id: created.id, slug: created.slug };
      }

      const eligibleRecipients =
        (eligibleByCategoryId.get(meta.id) ?? 0) +
        (eligibleByCategoryName.get(item.category) ?? 0);

      categories.push({
        id: meta.id,
        slug: meta.slug,
        name: item.category,
        totalBusinesses: item._count.id,
        withoutWebsite: withoutWebsiteMap.get(item.category) ?? 0,
        averageLeadScore: Math.round(item._avg.leadScore ?? 0),
        averageDataQualityScore: Math.round(item._avg.dataQualityScore ?? 0),
        eligibleRecipients
      });
    }

    return reply.status(200).send({ categories });
  });
}
