import type { FastifyInstance } from "fastify";
import { prisma, type Prisma } from "@leadflow/database";
import { z } from "zod";

const SearchHistoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(15),
  location: z.string().trim().optional().default(""),
  status: z.string().trim().optional().default(""),
  dateFrom: z.string().trim().optional().default(""),
  dateTo: z.string().trim().optional().default(""),
  sortBy: z.enum(["createdAt", "totalFound", "newSaved"]).default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc")
});

export async function searchHistoryRoutes(app: FastifyInstance): Promise<void> {
  app.get("/search-history", async (request, reply) => {
    const query = SearchHistoryQuerySchema.parse(request.query ?? {});
    const where: Prisma.DiscoverySearchWhereInput = {};

    if (query.location) {
      where.placeName = { contains: query.location, mode: "insensitive" };
    }
    if (query.status && query.status !== "ALL") {
      where.status = query.status as never;
    }
    if (query.dateFrom || query.dateTo) {
      where.createdAt = {
        ...(query.dateFrom ? { gte: new Date(query.dateFrom) } : {}),
        ...(query.dateTo ? { lte: new Date(`${query.dateTo}T23:59:59.999Z`) } : {})
      };
    }

    const skip = (query.page - 1) * query.limit;
    const [items, total] = await Promise.all([
      prisma.discoverySearch.findMany({
        where,
        orderBy: { [query.sortBy]: query.sortOrder },
        skip,
        take: query.limit
      }),
      prisma.discoverySearch.count({ where })
    ]);

    const totalPages = Math.max(1, Math.ceil(total / query.limit));

    return reply.status(200).send({
      searches: items,
      items,
      total,
      page: query.page,
      limit: query.limit,
      totalPages
    });
  });
}
