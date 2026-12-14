# Public storefront field audit

On 27 November 2026, the audit sampled five distinct listings from each of six keyword searches covering medication, specialty products, sunscreen, shampoo, diapers and fragrance. It read the anonymous product page for each SKU and compared its structured offer with the selling price rendered in the same HTML response.

| Field or check | Observed across 30 listings |
|---|---:|
| Selling price agrees with rendered BRL amount | 30 |
| Structured list price | 30 |
| Source discount percentage | 10 |
| Seller name | 29 |
| Numeric storefront stock signal | 30 |
| Listings with zero stock signal | 3 |

Nine records had a positive source percentage. A difference between the two prices can exist even when the store omits the percentage. Consumers receive null for that field. Storefront availability is distinct from branch stock.

Run `node scripts/audit-offers.mjs` with Node and curl. The JSON output includes SKU, source URLs, observation time, reference price and rendered price. Catalog and storefront prices are separate observations. Public product-page data can change, including the subset of fields rendered.

### Price after the page loads

On 28 November 2026 around 23:05 UTC, the anonymous HTML and the loaded Drogasil page without a selected postcode both showed R$40.00 for Pratium 140 mg/mL, 15 mL. The online price tool returned R$40.00 with a list price of R$41.24. A second browser session with a saved postcode displayed R$39.98 for the same bottle and seller. The observations establish which amount each session displayed. They do not isolate the cause of the difference.

The Actor publishes an October observation of this pack. Its historical result identifies a reproducible product for testing. A same-time comparison with a running Actor remains open. [Drogasil product page](https://www.drogasil.com.br/pratium-140mg-gotas-frasco-15ml.html) · [Actor example](https://apify.com/automation-lab/drogasil-pharmacy-products-prices#example-output)
