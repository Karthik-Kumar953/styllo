/**
 * Styllo analyzer sessions (the legacy Session collection) aggregated for the
 * platform dashboard. Needs MongoDB; without it the dashboard says so instead
 * of showing zeros.
 */
const mongoose = require("mongoose");

function createSessionSource() {
  /** @returns {Promise<{available:boolean, reason?:string, total?:number, byDay?:{date:string,count:number}[], byMode?:{name:string,count:number}[], byAiModel?:{name:string,count:number}[]}>} */
  async function aggregate({ since }) {
    if (mongoose.connection.readyState !== 1) {
      if (!process.env.MONGODB_URI) return { available: false, reason: "MongoDB is not configured, so analyzer sessions are not stored." };
      try {
        await require("../../config/db").connectDB();
      } catch {
        return { available: false, reason: "MongoDB is not reachable right now." };
      }
      if (mongoose.connection.readyState !== 1) return { available: false, reason: "MongoDB is not reachable right now." };
    }
    const Session = require("../../models/Session");
    const [res] = await Session.aggregate([
      { $match: { createdAt: { $gte: since } } },
      {
        $facet: {
          total: [{ $count: "n" }],
          byDay: [
            { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "UTC" } }, count: { $sum: 1 } } },
            { $sort: { _id: 1 } },
          ],
          byMode: [{ $group: { _id: "$mode", count: { $sum: 1 } } }, { $sort: { count: -1 } }],
          byAiModel: [{ $match: { aiModel: { $nin: [null, ""] } } }, { $group: { _id: "$aiModel", count: { $sum: 1 } } }, { $sort: { count: -1 } }],
        },
      },
    ]);
    return {
      available: true,
      total: res.total[0]?.n || 0,
      byDay: res.byDay.map((r) => ({ date: r._id, count: r.count })),
      byMode: res.byMode.map((r) => ({ name: r._id || "unknown", count: r.count })),
      byAiModel: res.byAiModel.map((r) => ({ name: r._id, count: r.count })),
    };
  }
  return { aggregate };
}

module.exports = { createSessionSource };
