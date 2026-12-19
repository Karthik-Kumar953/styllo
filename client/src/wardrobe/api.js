import { api } from "../platform/apiClient.js";

const B = "/api/wardrobe";

/** Thin wrappers over the wardrobe API; every call needs a signed-in user. */
export const wardrobeApi = {
  listItems: (query, signal) => api.get(`${B}/items`, { query, signal }),
  getItem: (id, signal) => api.get(`${B}/items/${id}`, { signal }),
  createItem: (body) => api.post(`${B}/items`, body),
  updateItem: (id, body) => api.patch(`${B}/items/${id}`, body),
  deleteItem: (id) => api.delete(`${B}/items/${id}`),
  logWear: (id, date) => api.post(`${B}/items/${id}/wear`, date ? { date } : {}),
  unlogWear: (id, date) => api.delete(`${B}/items/${id}/wear/${date}`),

  collections: (signal) => api.get(`${B}/collections`, { signal }),
  createCollection: (body) => api.post(`${B}/collections`, body),
  updateCollection: (id, body) => api.put(`${B}/collections/${id}`, body),
  deleteCollection: (id) => api.delete(`${B}/collections/${id}`),

  outfits: (signal) => api.get(`${B}/outfits`, { signal }),
  outfitHistory: (signal) => api.get(`${B}/outfits/history`, { signal }),
  createOutfit: (body) => api.post(`${B}/outfits`, body),
  deleteOutfit: (id) => api.delete(`${B}/outfits/${id}`),
  wearOutfit: (id, date) => api.post(`${B}/outfits/${id}/wear`, date ? { date } : {}),

  planner: (week, signal) => api.get(`${B}/planner`, { query: { week }, signal }),
  savePlanner: (week, days) => api.put(`${B}/planner`, { week, days }),

  summary: (signal) => api.get(`${B}/insights/summary`, { signal }),
  duplicates: (signal) => api.get(`${B}/insights/duplicates`, { signal }),
  dismissDuplicate: (a, b) => api.post(`${B}/insights/duplicates/dismiss`, { a, b }),
  combinations: (signal) => api.get(`${B}/insights/combinations`, { signal }),
  essentials: (signal) => api.get(`${B}/insights/essentials`, { signal }),
  compatibility: (body) => api.post(`${B}/insights/compatibility`, body),
  capsule: (body) => api.post(`${B}/insights/capsule`, body),
  packing: (body) => api.post(`${B}/insights/packing`, body),
  weather: (body) => api.post(`${B}/insights/weather`, body),

  exportAll: (signal) => api.get(`${B}/export`, { signal }),
  deleteAll: () => api.delete(`${B}/data`, { query: { confirm: "yes" } }),
};

/** Every item (thumbnails included), following pagination. The server caps a wardrobe at 500. */
export async function fetchAllItems(signal) {
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const r = await wardrobeApi.listItems({ page, pageSize: 100, sort: "name" }, signal);
    out.push(...r.items);
    if (out.length >= r.total || !r.items.length) break;
  }
  return out;
}
