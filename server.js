

import express from "express";
import path from "path";
import { fileURLToPath } from "url";

const app = express();
const PORT = process.env.PORT || 3000;

const DOMAIN = process.env.SHOPIFY_STORE_DOMAIN;
const CLIENT_ID = process.env.SHOPIFY_CLIENT_ID;
const CLIENT_SECRET = process.env.SHOPIFY_CLIENT_SECRET;
const API_VERSION = process.env.SHOPIFY_API_VERSION || "2026-10";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

let cachedToken = null;
let tokenExpiresAt = 0;

function configReady() {
  return Boolean(DOMAIN && CLIENT_ID && CLIENT_SECRET);
}

async function getToken() {
  if (!configReady()) {
    throw new Error("Shopify credentials are missing.");
  }

  if (cachedToken && Date.now() < tokenExpiresAt - 60000) {
    return cachedToken;
  }

  const domain = DOMAIN.replace(/^https?:\/\//, "").replace(/\/$/, "");

  const response = await fetch(
    `https://${domain}/admin/oauth/access_token`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET
      })
    }
  );

  const data = await response.json();

  if (!response.ok || !data.access_token) {
    throw new Error("Shopify token request failed: " +
      JSON.stringify(data));
  }

  cachedToken = data.access_token;
  tokenExpiresAt = Date.now() + data.expires_in * 1000;

  return cachedToken;
}

async function shopifyRequest(query, variables = {}) {
  const token = await getToken();
  const domain = DOMAIN.replace(/^https?:\/\//, "").replace(/\/$/, "");

  const response = await fetch(
    `https://${domain}/admin/api/${API_VERSION}/graphql.json`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Access-Token": token
      },
      body: JSON.stringify({ query, variables })
    }
  );

  const data = await response.json();

  if (!response.ok || data.errors) {
    throw new Error(JSON.stringify(data.errors || data));
  }

  return data.data;
}

app.get("/api/status", async (_req, res) => {
  try {
    await getToken();
    res.json({
      configured: true,
      connected: true,
      message: "Shopify connected successfully."
    });
  } catch (error) {
    res.status(400).json({
      configured: configReady(),
      connected: false,
      error: error.message
    });
  }
});

app.get("/api/products", async (_req, res) => {
  try {
    const data = await shopifyRequest(`
      query {
        products(first: 20) {
          nodes {
            id
            title
            status
          }
        }
      }
    `);

    res.json({ products: data.products.nodes });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post("/api/products", async (req, res) => {
  const { title, description, price } = req.body || {};

  if (!title || price === undefined || price === "") {
    return res.status(400).json({
      error: "Product title and price are required."
    });
  }

  const numericPrice = Number(price);

  if (!Number.isFinite(numericPrice) || numericPrice < 0) {
    return res.status(400).json({
      error: "Invalid product price."
    });
  }

  try {
    const created = await shopifyRequest(`
      mutation CreateProduct($product: ProductCreateInput!) {
        productCreate(product: $product) {
          product {
            id
            title
            variants(first: 1) {
              nodes {
                id
              }
            }
          }
          userErrors {
            field
            message
          }
        }
      }
    `, {
      product: {
        title: String(title).trim(),
        descriptionHtml: String(description || ""),
        status: "DRAFT"
      }
    });

    const result = created.productCreate;

    if (result.userErrors.length) {
      throw new Error(JSON.stringify(result.userErrors));
    }

    const product = result.product;
    const variant = product.variants.nodes[0];

    if (!variant) {
      throw new Error("Default product variant was not returned.");
    }

    const updated = await shopifyRequest(`
      mutation UpdatePrice(
        $productId: ID!,
        $variants: [ProductVariantsBulkInput!]!
      ) {
        productVariantsBulkUpdate(
          productId: $productId,
          variants: $variants
        ) {
          productVariants {
            id
            price
          }
          userErrors {
            field
            message
          }
        }
      }
    `, {
      productId: product.id,
      variants: [{
        id: variant.id,
        price: numericPrice.toFixed(2)
      }]
    });

    const priceResult = updated.productVariantsBulkUpdate;

    if (priceResult.userErrors.length) {
      throw new Error(JSON.stringify(priceResult.userErrors));
    }

    res.status(201).json({
      product: {
        id: product.id,
        title: product.title,
        price: numericPrice.toFixed(2),
        status: "DRAFT"
      }
    });app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => {
  console.log("Gauri Shopify Agent running on port " + PORT);
});
