import express from "express";
import path from "path";
import { fileURLToPath } from "url";

const app = express();
const PORT = process.env.PORT || 3000;
const SHOPIFY_STORE_DOMAIN = process.env.SHOPIFY_STORE_DOMAIN;
const SHOPIFY_ADMIN_ACCESS_TOKEN = process.env.SHOPIFY_ADMIN_ACCESS_TOKEN;
const SHOPIFY_API_VERSION = process.env.SHOPIFY_API_VERSION || "2025-10";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

function configReady() {
  return Boolean(SHOPIFY_STORE_DOMAIN && SHOPIFY_ADMIN_ACCESS_TOKEN);
}

async function shopifyRequest(endpoint, options = {}) {
  if (!configReady()) {
    throw new Error("Shopify credentials are not configured. Add SHOPIFY_STORE_DOMAIN and SHOPIFY_ADMIN_ACCESS_TOKEN in Render environment variables.");
  }
  const domain = SHOPIFY_STORE_DOMAIN.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const response = await fetch(`https://${domain}/admin/api/${SHOPIFY_API_VERSION}/${endpoint}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Access-Token": SHOPIFY_ADMIN_ACCESS_TOKEN,
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.errors ? JSON.stringify(data.errors) : `Shopify returned HTTP ${response.status}`);
  }
  return data;
}

app.get("/api/status", (_req, res) => {
  res.json({ configured: configReady(), message: configReady() ? "Shopify credentials are set." : "Shopify credentials are not set yet." });
});

app.get("/api/products", async (_req, res) => {
  try {
    const data = await shopifyRequest("products.json?limit=20");
    res.json({ products: data.products || [] });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post("/api/products", async (req, res) => {
  const { title, description, price } = req.body || {};
  if (!title || price === undefined || price === "") {
    return res.status(400).json({ error: "Please provide a product title and price." });
  }
  const numericPrice = Number(price);
  if (!Number.isFinite(numericPrice) || numericPrice < 0) {
    return res.status(400).json({ error: "Price must be a valid non-negative number." });
  }
  try {
    const data = await shopifyRequest("products.json", {
      method: "POST",
      body: JSON.stringify({
        product: {
          title: String(title).trim(),
          body_html: String(description || ""),
          status: "draft",
          variants: [{ price: numericPrice.toFixed(2) }]
        }
      })
    });
    res.status(201).json({ product: data.product });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(`Gauri Shopify helper listening on port ${PORT}`);
});
