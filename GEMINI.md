# SwiphtGreen 2.0 - System Architecture Master Context

You are the local codebase execution agent for SwiphtGreen.com. All code generated must be production-ready, highly secure, fully written out with no truncated sections or assumptions, and strict error handling.

## 1. Brand & Color Palette System
- Primary Accent / Actions: `#049f82` (Deep Teal)
- Interactive Elements / Gradients: `#049f82` to `#0afacd` (Teal to Bright Cyan)
- Subtle Component Backgrounds: `#ddfdf7` (Light Teal Tint)
- Muted Typography / Borders: `#474848` (Slate Gray)
- Primary Background Canvas: `#fafbfb` (Clean Off-white)
- Deep Contrast Text & UI: `#131313` (Rich Jet Black)

## 2. Technical Stack Boundaries
- Backend Environment: Node.js + Express
- Database Layers: Google Sheets (Administrative CMS) + Firebase Firestore (Application Runtime)
- Storage Layer: Google Cloud Storage (GCS) - Bucket: `swiphtgreen-products`
- Communications: Brevo REST API (Transaction notifications) + Zoho Gateway (OTP Authentication)
- Deployment Platform: Google Cloud Run (Containerized Serverless Deployment mapped to swiphtgreen.com domain with automated SSL)
  - GCP Project ID: `swiphtgreen-prod`
  - Deployment Region: `europe-west1`
  - Service Name: `swiphtgreen-backend`
  - Service Account: `swiphtgreen-backend@swiphtgreen-prod.iam.gserviceaccount.com`
  - Deployment Command: `npm run deploy:prod` (already includes `--project swiphtgreen-prod --region europe-west1` flags)

## 3. Core Database Collection & Sheet Headers
- **Inventory_Pricing Tab:** `item_id`, `component_name`, `unit_price_ngn`, `warranty_years`, `brand`, `image_url`
- **orders Collection:** 
  - Tracks status: `PENDING_PAYMENT`, `RECEIPT_UPLOADED`, `PAYMENT_RECEIVED`, `CONFIRMED`
  - Fields include: `orderId`, `orderReferenceCode`, `userId`, `financials` (baseTotalNgn, specialDiscountNgn, extraFeesNgn, finalObligationNgn), `paymentTracking` (bankReferenceDescription, receiptGcsUrl, kudaTransactionId)

## 4. Webhook Security Verification (Kuda Bank) - [DEFERRED / POST-GO-LIVE]
- Status: This integration is deferred for post-go-live implementation. Do not enable or enforce active webhook verification in the current pre-go-live release.
- Planned Webhook Endpoint: `POST /api/kuda/webhook`
- Planned Header Verification: Validated using the `X-Kuda-Signature` header string parameter.
- Planned Signature Verification Algorithm: Recreate locally via `crypto.createHmac('sha256', process.env.KUDA_WEBHOOK_SECRET).update(req.body).digest('hex')` using raw payload strings to prevent timing attacks.

## 5. Mathematical UI Engines
- Annual Power Yield Equation: 
  Panel Count * 0.5 kW * 4.5 Peak Sun Hours * 365 Days * 0.82 Efficiency = Y_annual
- Financial Savings Equation: Y_annual * ₦100 = V_savings
- Payback Equation: Total System Price / (₦85,000 * 12 Months) = T_payback