const axios = require('axios');
const PDFDocument = require('pdfkit');
const path = require('path');
const fs = require('fs');
const https = require('https');

const fontPath = path.resolve(__dirname, 'DejaVuSans.ttf');
const fontBoldPath = path.resolve(__dirname, 'DejaVuSans-Bold.ttf');

function calculateInvoiceSummary(pricing, customItems = []) {
    const surchargesTotalNgn = customItems.length > 0
        ? customItems.reduce((sum, item) => sum + parseFloat(item.cost || 0), 0)
        : 0;
    const standardSubtotalNgn = pricing.hardwareTotalNgn + pricing.serviceChargeNgn;
    const standardWithSurchargesNgn = standardSubtotalNgn + surchargesTotalNgn;
    const finalObligationNgn = pricing.totalCapExNgn;
    const discountNgn = Math.max(0, standardWithSurchargesNgn - finalObligationNgn);
    const discountPercentage = standardWithSurchargesNgn > 0
        ? Math.round((discountNgn / standardWithSurchargesNgn) * 100)
        : 0;

    return {
        surchargesTotalNgn,
        standardSubtotalNgn,
        standardWithSurchargesNgn,
        finalObligationNgn,
        discountNgn,
        discountPercentage
    };
}

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
})[character]);

/**
 * Ensures that Unicode-complete fonts (DejaVu Sans) are downloaded locally to correct
 * Naira (₦) and Approximately Equal (≈) glyph-rendering issues.
 * Gracefully falls back to standard Helvetica on failure or offline states.
 */
async function ensureFontsExist() {
    try {
        if (!fs.existsSync(fontPath)) {
            console.log('[EmailService] Downloading DejaVuSans.ttf from CDN...');
            const response = await axios.get('https://cdn.jsdelivr.net/npm/dejavu-fonts-ttf@2.37.3/ttf/DejaVuSans.ttf', { responseType: 'arraybuffer', timeout: 10000 });
            fs.writeFileSync(fontPath, Buffer.from(response.data));
            console.log('[EmailService] DejaVuSans.ttf downloaded successfully.');
        }
        if (!fs.existsSync(fontBoldPath)) {
            console.log('[EmailService] Downloading DejaVuSans-Bold.ttf from CDN...');
            const response = await axios.get('https://cdn.jsdelivr.net/npm/dejavu-fonts-ttf@2.37.3/ttf/DejaVuSans-Bold.ttf', { responseType: 'arraybuffer', timeout: 10000 });
            fs.writeFileSync(fontBoldPath, Buffer.from(response.data));
            console.log('[EmailService] DejaVuSans-Bold.ttf downloaded successfully.');
        }
        return true;
    } catch (err) {
        console.warn('[EmailService] Failed to fetch Unicode TrueType fonts, falling back to PDF standard fonts:', err.message);
        return false;
    }
}

/**
 * Core function to build a highly professional, well-formatted invoice PDF document.
 * Incorporates the SwiphtGreen logo in standard letterhead format and resolves the image context safely.
 */
async function generateInvoicePdf(details, customerName, email) {
    // Dynamically trigger font caching layer
    await ensureFontsExist();

    return new Promise((resolve, reject) => {
        try {
            const doc = new PDFDocument({ margin: 50 });
            const chunks = [];

            doc.on('data', (chunk) => chunks.push(chunk));
            doc.on('end', () => resolve(Buffer.concat(chunks)));
            doc.on('error', (err) => reject(err));

            const fontsAvailable = fs.existsSync(fontPath) && fs.existsSync(fontBoldPath);
            if (fontsAvailable) {
                doc.registerFont('DejaVuSans', fontPath);
                doc.registerFont('DejaVuSansBold', fontBoldPath);
                doc.font('DejaVuSans');
            } else {
                doc.font('Helvetica');
            }

            const fontReg = fontsAvailable ? 'DejaVuSans' : 'Helvetica';
            const fontBold = fontsAvailable ? 'DejaVuSansBold' : 'Helvetica-Bold';

            // 1. SwiphtGreen Logo (Letterhead)
            const primaryLogoPath = path.resolve(__dirname, '../public/swiphtgreen-logo.png');
            const fallbackLogoPath = path.resolve(__dirname, '../Logos/Swipht Green Logo.png');
            const logoPath = fs.existsSync(primaryLogoPath) ? primaryLogoPath : (fs.existsSync(fallbackLogoPath) ? fallbackLogoPath : null);
            if (logoPath) {
                // top-left positioning, reasonably sized (e.g., width: 120)
                doc.image(logoPath, 50, 45, { width: 120 });
            } else {
                doc.fillColor('#049f82')
                   .font(fontBold)
                   .fontSize(20)
                   .text('SwiphtGreen', 50, 50);
            }

            // 2. Letterhead Info (Top Right)
            doc.fillColor('#474848')
               .font(fontBold)
               .fontSize(18)
               .text('INVOICE / PROPOSAL', 300, 50, { align: 'right' });

            doc.font(fontReg)
               .fontSize(9)
               .fillColor('#474848')
               .text('SwiphtGreen Energy Ltd.', 300, 72, { align: 'right' })
               .text('swiphtgreen@gmail.com', 300, 85, { align: 'right' })
               .text('www.swiphtgreen.com', 300, 98, { align: 'right' });

            // Draw a subtle horizontal divider line
            doc.strokeColor('#ddfdf7')
               .lineWidth(1)
               .moveTo(50, 130)
               .lineTo(550, 130)
               .stroke();

            // 3. Customer & Invoice Metadata
            const configId = details.configId || 'N/A';
            const invoiceDate = new Date().toLocaleDateString('en-US', {
                year: 'numeric', month: 'long', day: 'numeric'
            });

            doc.fillColor('#131313')
               .font(fontBold)
               .fontSize(10)
               .text('CLIENT DETAILS', 50, 150)
               .font(fontReg)
               .fillColor('#474848')
               .text(`Name: ${customerName || 'Customer'}`, 50, 165)
               .text(`Email: ${email}`, 50, 178);

            doc.fillColor('#131313')
               .font(fontBold)
               .fontSize(10)
               .text('INVOICE DETAILS', 300, 150)
               .font(fontReg)
               .fillColor('#474848');

            if (details.invoiceNumber) {
                // NEW ISSUANCE ONLY: Unique audit invoice number and WAT issuance timestamp
                const formattedIssuedAt = formatLagosDateTime(details.invoicedAt || new Date());
                doc.text(`Invoice #: ${details.invoiceNumber}`, 300, 165)
                   .text(`Proposal ID: ${configId}`, 300, 178)
                   .text(`Issued: ${formattedIssuedAt}`, 300, 191)
                   .text('Status: INVOICED', 300, 204);
            } else {
                // PAST / HISTORICAL INVOICES: Preserve exact existing layout for audit integrity
                doc.text(`Proposal ID: ${configId}`, 300, 165)
                   .text(`Date: ${invoiceDate}`, 300, 178)
                   .text('Status: INVOICED', 300, 191);
            }

            // Divider
            doc.strokeColor('#ddfdf7')
               .lineWidth(1)
               .moveTo(50, 215)
               .lineTo(550, 215)
               .stroke();

            // 4. System Specifications Table Header
            doc.fillColor('#131313')
               .font(fontBold)
               .fontSize(11)
               .text('SYSTEM SPECIFICATIONS & HARDWARE', 50, 230);

            // Simple table
            let y = 255;
            doc.fillColor('#049f82')
               .font(fontBold)
               .fontSize(9)
               .text('Component Description', 55, y)
               .text('Qty', 380, y, { width: 40, align: 'center' })
               .text('Rating / Type', 440, y, { width: 100, align: 'right' });

            doc.strokeColor('#049f82')
               .lineWidth(1.5)
               .moveTo(50, y + 14)
               .lineTo(550, y + 14)
               .stroke();

            y += 22;
            doc.font(fontReg).fontSize(9.5).fillColor('#131313');

            // Panels Row
            doc.text('Solar Panels: Jinko 530W Premium Mono', 55, y)
               .text(`${details.specs.panelCount}`, 380, y, { width: 40, align: 'center' })
               .text(`${details.specs.panelWattage}W`, 440, y, { width: 100, align: 'right' });

            y += 18;
            // Inverter Row
            doc.text('Inverter: Hybrid Smart Inverter', 55, y)
               .text(`${details.specs.inverterCount}`, 380, y, { width: 40, align: 'center' })
               .text(`${details.specs.inverterModel}`, 440, y, { width: 100, align: 'right' });

            y += 18;
            // Batteries Row
            if (details.specs.battery15kwhCount > 0) {
                doc.text('Battery: SwiphtGreen Lithium 15kWh Module', 55, y)
                   .text(`${details.specs.battery15kwhCount}`, 380, y, { width: 40, align: 'center' })
                   .text('15kWh', 440, y, { width: 100, align: 'right' });
                y += 18;
            }
            if (details.specs.battery5kwhCount > 0) {
                doc.text('Battery: SwiphtGreen Lithium 5kWh Module', 55, y)
                   .text(`${details.specs.battery5kwhCount}`, 380, y, { width: 40, align: 'center' })
                   .text('5kWh', 440, y, { width: 100, align: 'right' });
                y += 18;
            }
            if (!details.specs.battery15kwhCount && !details.specs.battery5kwhCount) {
                doc.text('Battery Storage: No battery modules configured', 55, y)
                   .text('0', 380, y, { width: 40, align: 'center' })
                   .text('-', 440, y, { width: 100, align: 'right' });
                y += 18;
            }

            // Custom Line Items / Surcharges row
            if (!details.isDeal && details.customItems && details.customItems.length > 0) {
                details.customItems.forEach(item => {
                    doc.text(`Custom: ${item.name}`, 55, y)
                       .text('1', 380, y, { width: 40, align: 'center' })
                       .text(`₦${Math.round(item.cost).toLocaleString('en-NG')}`, 440, y, { width: 100, align: 'right' });
                    y += 18;
                });
            }

            // Draw Specs Border Box
            doc.strokeColor('#ddfdf7')
               .lineWidth(1)
               .moveTo(50, 250)
               .lineTo(550, 250)
               .lineTo(550, y)
               .lineTo(50, y)
               .lineTo(50, 250)
               .stroke();

            y += 20; // Increased spacing for clear visual breathing room

            // 5. Performance Metrics
            doc.fillColor('#131313')
               .font(fontBold)
               .fontSize(10)
               .text('SYSTEM PERFORMANCE METRICS', 50, y);

            y += 18;
            doc.font(fontReg).fontSize(9).fillColor('#474848')
               .text(`Total Solar Array Size: ${details.systemMetrics.pv_kWp} kWp`, 55, y)
               .text(`Estimated Daily Solar Yield: ${details.systemMetrics.daily_generation_kWh} kWh / day`, 300, y);

            y += 26; // Increased spacing

            // 6. Financial Summary Box
            const rate = details.pricing.usdRate || 1500;
            const formattedNgn = (val) => Math.round(val).toLocaleString('en-NG');
            const formattedUsd = (val) => Math.round(val / rate).toLocaleString('en-US');

            const {
                surchargesTotalNgn,
                standardSubtotalNgn,
                standardWithSurchargesNgn,
                finalObligationNgn,
                discountNgn,
                discountPercentage
            } = calculateInvoiceSummary(details.pricing, details.customItems || []);
            const dealBaseTotalNgn = details.dealPriceNgn != null
                ? Number(details.dealPriceNgn)
                : finalObligationNgn - surchargesTotalNgn;

            let rectHeight = 100;
            if (details.isDeal) {
                rectHeight += 30;
                rectHeight += (details.customItems || []).length * 15;
            } else if (surchargesTotalNgn > 0) {
                rectHeight += 15;
            }
            if (discountNgn > 0) rectHeight += 15;

            doc.fillColor('#049f82')
               .rect(50, y, 500, rectHeight)
               .fill();

            // Text overlay on green box
            doc.fillColor('#fafbfb');
            doc.font(fontBold).fontSize(11).text('FINANCIAL SUMMARY', 65, y + 12);

            let lineY = y + 36;
            doc.font(fontReg).fontSize(9)
               .text(`Hardware Subtotal:`, 65, lineY)
               .text(`₦${formattedNgn(details.pricing.hardwareTotalNgn)}  (≈ $${formattedUsd(details.pricing.hardwareTotalNgn)})`, 300, lineY, { align: 'right', width: 235 });

            lineY += 15;
            doc.text(`Service Fee (Delivery, Installation & Commissioning):`, 65, lineY)
               .text(`₦${formattedNgn(details.pricing.serviceChargeNgn)}  (≈ $${formattedUsd(details.pricing.serviceChargeNgn)})`, 300, lineY, { align: 'right', width: 235 });

            if (details.isDeal) {
                lineY += 15;
                doc.font(fontBold).text(`Normal Total:`, 65, lineY)
                   .text(`₦${formattedNgn(standardSubtotalNgn)}  (≈ $${formattedUsd(standardSubtotalNgn)})`, 300, lineY, { align: 'right', width: 235 });
                doc.font(fontReg);
            }

            if (discountNgn > 0) {
                lineY += 15;
                doc.text(details.isDeal ? `Deal Discount (${discountPercentage}% Off):` : `Special Discount Offered (${discountPercentage}% Off):`, 65, lineY)
                   .text(`-₦${formattedNgn(discountNgn)}  (≈ -$${formattedUsd(discountNgn)})`, 300, lineY, { align: 'right', width: 235 });
            }

            if (details.isDeal) {
                lineY += 15;
                doc.font(fontBold).text(`Deal Total:`, 65, lineY)
                   .text(`₦${formattedNgn(dealBaseTotalNgn)}  (≈ $${formattedUsd(dealBaseTotalNgn)})`, 300, lineY, { align: 'right', width: 235 });
                doc.font(fontReg);

                (details.customItems || []).forEach(item => {
                    lineY += 15;
                    doc.text(`Additional: ${item.name}`, 65, lineY, { width: 225, ellipsis: true })
                       .text(`₦${formattedNgn(item.cost)}  (≈ $${formattedUsd(item.cost)})`, 300, lineY, { align: 'right', width: 235 });
                });
            } else if (surchargesTotalNgn > 0) {
                lineY += 15;
                doc.text(`Surcharges & Custom Accessories:`, 65, lineY)
                   .text(`₦${formattedNgn(surchargesTotalNgn)}  (≈ $${formattedUsd(surchargesTotalNgn)})`, 300, lineY, { align: 'right', width: 235 });
            }

            lineY += 15;
            doc.strokeColor('#fafbfb')
               .lineWidth(0.5)
               .moveTo(65, lineY)
               .lineTo(535, lineY)
               .stroke();

            lineY += 8;
            doc.font(fontBold).fontSize(11.5)
               .text(details.isDeal ? `Final Amount Due:` : `Total Solar Investment:`, 65, lineY)
               .text(`₦${formattedNgn(finalObligationNgn)}  (≈ $${formattedUsd(finalObligationNgn)})`, 300, lineY, { align: 'right', width: 235 });

            y += rectHeight + 15; // Space after Financial Summary Box

            // 6.5 Bank Transfer Details Section
            doc.fillColor('#131313')
               .font(fontBold)
               .fontSize(10)
               .text('BANK TRANSFER DETAILS', 50, y);

            y += 18;
            doc.font(fontBold).fontSize(9).fillColor('#131313').text('Bank:', 55, y)
               .font(fontReg).fillColor('#474848').text('Kuda Bank', 160, y);
               
            y += 15;
            doc.font(fontBold).fontSize(9).fillColor('#131313').text('Account Name:', 55, y)
               .font(fontReg).fillColor('#474848').text('Swipht Greenergy', 160, y);
               
            y += 15;
            doc.font(fontBold).fontSize(9).fillColor('#131313').text('Account Number:', 55, y)
               .font(fontReg).fillColor('#474848').text('3000936821', 160, y);

            // Polished, light-teal outline around the bank details
            doc.strokeColor('#ddfdf7')
               .lineWidth(1)
               .moveTo(50, y - 42)
               .lineTo(550, y - 42)
               .lineTo(550, y + 15)
               .lineTo(50, y + 15)
               .lineTo(50, y - 42)
               .stroke();

            y += 35; // Space before Payment Terms

            // 7. Payment Terms / Instructions
            doc.fillColor('#131313')
               .font(fontBold)
               .fontSize(9.5)
               .text('PAYMENT & INSTALLATION TERMS', 50, y);

            doc.font(fontReg).fontSize(8.5).fillColor('#474848');
            y += 16;
            if (details.isDeal) {
                doc.fillColor('#065f46').font(fontBold).text(`• Promotional Deal Bundle: "${details.dealName || 'Special Solar Bundle'}" (Subject to hardware availability and stock verification)`, 55, y);
                y += 12;
                doc.fillColor('#474848').font(fontReg);
            }
            doc.text('• Direct bank transfer to the Kuda details above is required to initiate procurement and logistics.', 55, y);
            y += 12;
            doc.text('• Installation is typically completed within 3 to 5 business days after payment confirmation.', 55, y);
            y += 12;
            doc.text('• Warranty: 12-Year Panel Warranty | 5-Year Inverter Warranty | 10-Year Lithium Battery Warranty.', 55, y);

            // 8. Support & Contact fine-print footer notes (Proper Treatment)
            y += 18;
            doc.strokeColor('#ddfdf7')
               .lineWidth(0.5)
               .moveTo(50, y)
               .lineTo(550, y)
               .stroke();

            y += 10;
            doc.font(fontBold)
               .fontSize(8)
               .fillColor('#131313')
               .text('SUPPORT & ENQUIRIES:', 50, y);
            
            y += 12;
            doc.font(fontReg)
               .fontSize(8)
               .fillColor('#474848')
               .text('Phone: +2347015136648  |  Please text or WhatsApp before calling for enquiries or invoice updates.', 55, y);

            y += 28;
            // Footer Brand
            doc.fontSize(8.5)
               .fillColor('#049f82')
               .font(fontBold)
               .text('Thank you for choosing SwiphtGreen as your clean energy partner!', 50, y, { align: 'center' });

            doc.end();
        } catch (err) {
            reject(err);
        }
    });
}

/**
 * General helper to send an email via Brevo SMTP API, now correctly supporting dynamic attachments (ICS and PDFs).
 */
async function sendEmail({ to, bcc, subject, htmlContent, attachment }) {
    const apiKey = process.env.BREVO_API_KEY;
    const recipients = Array.isArray(to) ? to : [{ email: to }];
    if (!apiKey || apiKey.includes('YOUR_PASTE_BREVO')) {
        const recipientList = recipients.map(r => r.email).join(', ');
        const attachmentText = attachment && attachment.length > 0 ? ` with ${attachment.length} attachment(s)` : '';
        console.warn(`[EmailService] Brevo API Key not configured. Simulated sending to ${recipientList}${attachmentText} with subject "${subject}":\n${htmlContent.substring(0, 150)}...`);
        return { success: true, simulated: true };
    }

    try {
        const payload = {
            sender: { name: 'SwiphtGreen', email: 'no-reply@swiphtgreen.com' },
            to: recipients,
            subject,
            htmlContent
        };

        if (bcc && Array.isArray(bcc) && bcc.length > 0) {
            payload.bcc = bcc;
        }

        if (attachment && Array.isArray(attachment) && attachment.length > 0) {
            payload.attachment = attachment;
        }

        const response = await axios.post('https://api.brevo.com/v3/smtp/email', payload, {
            headers: {
                'api-key': apiKey,
                'Content-Type': 'application/json'
            }
        });
        return { success: true, messageId: response.data.messageId };
    } catch (error) {
        const recipientList = recipients.map(r => r.email).join(', ');
        console.error(`[EmailService] Failed to send email to ${recipientList}:`, error.response ? error.response.data : error.message);
        throw new Error('Email delivery failed');
    }
}

async function sendOtpEmail(email, otp) {
    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddfdf7; border-radius: 8px; background-color: #fafbfb;">
            <div style="text-align: center; margin-bottom: 20px;">
                <h1 style="color: #049f82; margin: 0;">SwiphtGreen</h1>
                <p style="color: #474848; font-size: 0.9rem; margin-top: 5px;">Your independent power partner</p>
            </div>
            <h2 style="color: #131313; text-align: center; margin-bottom: 24px;">Your Access Code</h2>
            <p style="color: #474848; font-size: 1rem; line-height: 1.6; text-align: center;">
                Please use the following 6-digit One-Time Password (OTP) to securely access your SwiphtGreen configuration portal:
            </p>
            <div style="text-align: center; margin: 30px 0;">
                <span style="font-family: monospace; font-size: 32px; font-weight: bold; color: #049f82; letter-spacing: 5px; background-color: #ddfdf7; padding: 12px 24px; border-radius: 8px; border: 1px solid #0afacd;">
                    ${otp}
                </span>
            </div>
            <p style="color: #474848; font-size: 0.85rem; line-height: 1.5; text-align: center; margin-top: 30px;">
                This code is valid for exactly <strong>5 minutes</strong>. If you did not request this code, please ignore this email.
            </p>
            <hr style="border: 0; border-top: 1px solid #ddfdf7; margin: 30px 0;" />
            <p style="color: #474848; font-size: 0.75rem; text-align: center; margin: 0;">
                © 2026 SwiphtGreen. All rights reserved.
            </p>
        </div>
    `;
    return sendEmail({ to: email, subject: `${otp} is your SwiphtGreen access code`, htmlContent });
}

async function sendQuoteEmail(email, details, bookingInfo = null, customEmailMessage = null, customerName = null, type = 'STANDARD', denialReason = null) {
    const { specs, pricing, systemMetrics } = details;
    const rate = pricing.usdRate || 1500;
    const formattedNgn = (val) => Math.round(val).toLocaleString('en-NG');
    const formattedUsd = (val) => Math.round(val / rate).toLocaleString('en-US');

    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

    const formatWATDate = (iso) => {
        const date = new Date(iso);
        const watDate = new Date(date.getTime() + 1 * 60 * 60 * 1000);
        return `${dayNames[watDate.getUTCDay()]}, ${watDate.getUTCDate()} ${monthNames[watDate.getUTCMonth()]} ${watDate.getUTCFullYear()}`;
    };

    const formatWATTime = (iso) => {
        const date = new Date(iso);
        const watHour = (date.getUTCHours() + 1) % 24;
        const hour12 = watHour % 12 === 0 ? 12 : watHour % 12;
        const suffix = watHour >= 12 ? 'PM' : 'AM';
        return `${hour12}:00 ${suffix} WAT`;
    };

    let nameToUse = customerName || details.customerName || '';
    if (!nameToUse) {
        const localPart = email.split('@')[0];
        const segment = localPart.split(/[._-]/)[0];
        nameToUse = segment.charAt(0).toUpperCase() + segment.slice(1);
    }

    let emailGreetingAndBody = '';
    if (type === 'DRAFT') {
        emailGreetingAndBody = `
            <p style="font-size: 1rem; line-height: 1.6; color: #474848;">
                Hello ${nameToUse},
            </p>
            <p style="font-size: 1rem; line-height: 1.6; color: #474848;">
                Thank you for configuring your solar system with SwiphtGreen. Our sales/survey representative has compiled a customized solar proposal for you.
            </p>
            <p style="font-size: 1rem; line-height: 1.6; color: #78350f; background-color: #fef3c7; padding: 12px; border-left: 4px solid #f59e0b; border-radius: 4px;">
                <strong>Draft Proposal Under Review:</strong> This draft proposal has been submitted to our administrator for final price authorization. You will receive your official approved payable invoice as soon as the design is authorized. Please see the requested design specifications and pricing below.
            </p>
        `;
    } else if (type === 'APPROVED') {
        emailGreetingAndBody = `
            <p style="font-size: 1rem; line-height: 1.6; color: #474848;">
                Hello ${nameToUse},
            </p>
            <p style="font-size: 1rem; line-height: 1.6; color: #065f46; background-color: #ecfdf5; padding: 12px; border-left: 4px solid #10b981; border-radius: 4px;">
                <strong>Invoice Approved! Proceed to Payment:</strong> We are pleased to inform you that your customized solar proposal has been authorized and approved by our administrator! Please review the attached official invoice for complete payment details to secure your equipment.
            </p>
        `;
    } else if (type === 'DENIED') {
        emailGreetingAndBody = `
            <p style="font-size: 1rem; line-height: 1.6; color: #474848;">
                Hello ${nameToUse},
            </p>
            <p style="font-size: 1rem; line-height: 1.6; color: #991b1b; background-color: #fef2f2; padding: 12px; border-left: 4px solid #ef4444; border-radius: 4px;">
                <strong>Proposal Denied:</strong> Your customized solar proposal has been denied by our administrator for the following reason:<br>
                <span style="font-style: italic; font-weight: bold;">"${denialReason || 'Requires price/accessory adjustments.'}"</span><br><br>
                Please contact the proposal creator, <strong>${details.editedBy || 'your SwiphtGreen representative'}</strong>, to adjust your design and resubmit.
            </p>
        `;
    } else {
        emailGreetingAndBody = `
            <p style="font-size: 1rem; line-height: 1.6; color: #474848;">
                Hello ${nameToUse},
            </p>
            <p style="font-size: 1rem; line-height: 1.6; color: #474848;">
                Thank you for configuring your solar system with SwiphtGreen. We have designed and structured a customized solar solution tailored specifically to your electricity requirements.
            </p>
            <p style="font-size: 1rem; line-height: 1.6; color: #474848;">
                We have generated and attached your official PDF proposal invoice (<strong>SwiphtGreen_Invoice_${details.configId || 'Quote'}.pdf</strong>) to this email for your records. Please review the detailed specifications and financial breakdowns below.
            </p>
        `;
    }

    let bookingBlock = '';
    if (bookingInfo && bookingInfo.slot) {
        const formattedDate = formatWATDate(bookingInfo.slot);
        const formattedTime = formatWATTime(bookingInfo.slot);
        const invitesSent = bookingInfo.invitesSent === true;
        const calendarLink = bookingInfo.calendarLink ? `
                    <p style="margin: 0 0 8px 0; font-size: 0.95rem; color: #474848;"><strong>Event link:</strong> <a href="${bookingInfo.calendarLink}" style="color: #049f82; text-decoration: none;">Open master calendar event</a></p>` : '';

        bookingBlock = `
            <div style="background-color: #fff4da; padding: 18px; border-radius: 8px; border: 1px solid #ffe1a8; margin-bottom: 22px;">
                <p style="margin: 0 0 10px 0; font-size: 1rem; color: #333333;"><strong>Booking Status:</strong> A survey slot has been reserved, but the calendar invite is still pending.</p>
                <p style="margin: 0 0 10px 0; font-size: 0.95rem; color: #474848;">The full invitation will be delivered to your inbox once the booking is finalized.</p>
                <p style="margin: 0 0 6px 0; font-size: 0.95rem; color: #474848;"><strong>Requested slot:</strong> ${formattedDate} at ${formattedTime}</p>
                ${calendarLink}
                <p style="margin: 10px 0 0 0; font-size: 0.95rem; color: #333333; font-weight: 600;">Admin note:</p>
                <p style="margin: 0; font-size: 0.95rem; color: #474848;">If the invite was not automatically sent, please complete the event on the SwiphtGreen master calendar and send the final attendee invitation manually.</p>
                <p style="margin: 10px 0 0 0; font-size: 0.95rem; color: #474848;">Invite delivery status: <strong>${invitesSent ? 'sent' : 'pending manual completion'}</strong>.</p>
            </div>
        `;
    }

    // Dynamic Surcharges and Discount percentage
    const {
        surchargesTotalNgn,
        standardSubtotalNgn,
        standardWithSurchargesNgn,
        finalObligationNgn,
        discountNgn,
        discountPercentage
    } = calculateInvoiceSummary(pricing, details.customItems || []);
    const dealBaseTotalNgn = details.dealPriceNgn != null
        ? Number(details.dealPriceNgn)
        : finalObligationNgn - surchargesTotalNgn;
    const dealCustomItemRows = details.isDeal
        ? (details.customItems || []).map(item => `
            <tr>
                <td style="padding: 8px 0; color: #474848;"><strong>Additional: ${escapeHtml(item.name)}</strong></td>
                <td style="padding: 8px 0; text-align: right;">₦${formattedNgn(item.cost)} (≈ $${formattedUsd(item.cost)})</td>
            </tr>
        `).join('')
        : '';

    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddfdf7; border-radius: 8px; background-color: #fafbfb; color: #131313;">
            <div style="text-align: center; border-bottom: 2px solid #049f82; padding-bottom: 15px; margin-bottom: 25px;">
                <h1 style="color: #049f82; margin: 0;">SwiphtGreen</h1>
                <p style="color: #474848; font-size: 0.9rem; margin: 5px 0 0 0;">Your Custom Solar Proposal</p>
            </div>
            
            ${emailGreetingAndBody}
            ${bookingBlock}
            ${details.isDeal ? `
            <div style="background-color: #ecfdf5; border-left: 4px solid #10b981; padding: 14px 16px; border-radius: 6px; margin-bottom: 22px;">
                <div style="font-weight: bold; color: #065f46; font-size: 1.05rem; margin-bottom: 4px;">
                    🎉 Promotional Deal Bundle: ${details.dealName || 'Special Solar Deal'}
                </div>
                <div style="color: #047857; font-size: 0.9rem; margin-bottom: 6px;">
                    ${details.notes || 'Pre-packaged high efficiency solar bundle reserved with promotional pricing.'}
                </div>
                <div style="font-size: 0.8rem; color: #64748b; font-style: italic;">
                    * <strong>T&Cs Apply:</strong> ${details.termsNotice || 'Available strictly subject to hardware availability and stock verification.'}
                </div>
            </div>
            ` : ''}
            
            <h3 style="color: #049f82; border-bottom: 1px solid #ddfdf7; padding-bottom: 5px; margin-top: 25px;">1. System Specifications</h3>
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
                <tr>
                    <td style="padding: 8px 0; color: #474848;"><strong>Solar Panels:</strong></td>
                    <td style="padding: 8px 0; text-align: right;">${specs.panelCount} x Jinko 530W Premium Mono</td>
                </tr>
                <tr>
                    <td style="padding: 8px 0; color: #474848;"><strong>Inverter:</strong></td>
                    <td style="padding: 8px 0; text-align: right;">${specs.inverterCount} x ${specs.inverterModel} Hybrid Smart Inverter</td>
                </tr>
                <tr>
                    <td style="padding: 8px 0; color: #474848;"><strong>Battery Capacity:</strong></td>
                    <td style="padding: 8px 0; text-align: right;">
                        ${specs.battery15kwhCount > 0 ? `${specs.battery15kwhCount} x 15kWh Premium Lithium Module` : ''}
                        ${specs.battery15kwhCount > 0 && specs.battery5kwhCount > 0 ? '<br>' : ''}
                        ${specs.battery5kwhCount > 0 ? `${specs.battery5kwhCount} x 5kWh Lithium Module` : ''}
                        ${specs.battery5kwhCount === 0 && specs.battery15kwhCount === 0 ? 'No battery storage' : ''}
                    </td>
                </tr>
                <tr>
                    <td style="padding: 8px 0; color: #474848;"><strong>Total Solar Array:</strong></td>
                    <td style="padding: 8px 0; text-align: right;">${systemMetrics.pv_kWp} kWp</td>
                </tr>
                <tr>
                    <td style="padding: 8px 0; color: #474848;"><strong>Daily Solar Yield:</strong></td>
                    <td style="padding: 8px 0; text-align: right;">${systemMetrics.daily_generation_kWh} kWh / day</td>
                </tr>
            </table>

            <h3 style="color: #049f82; border-bottom: 1px solid #ddfdf7; padding-bottom: 5px;">2. Financial Summary</h3>
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 25px;">
                <tr>
                    <td style="padding: 8px 0; color: #474848;"><strong>Hardware Cost:</strong></td>
                    <td style="padding: 8px 0; text-align: right;">₦${formattedNgn(pricing.hardwareTotalNgn)} (≈ $${formattedUsd(pricing.hardwareTotalNgn)})</td>
                </tr>
                <tr>
                    <td style="padding: 8px 0; color: #474848;"><strong>Service Fee (Delivery & Install):</strong></td>
                    <td style="padding: 8px 0; text-align: right;">₦${formattedNgn(pricing.serviceChargeNgn)} (≈ $${formattedUsd(pricing.serviceChargeNgn)})</td>
                </tr>
                ${details.isDeal ? `
                <tr>
                    <td style="padding: 8px 0; color: #047857; font-weight: bold;"><strong>Normal Total:</strong></td>
                    <td style="padding: 8px 0; text-align: right; font-weight: bold;">₦${formattedNgn(standardSubtotalNgn)} (≈ $${formattedUsd(standardSubtotalNgn)})</td>
                </tr>
                ${dealCustomItemRows}
                ` : surchargesTotalNgn > 0 ? `
                <tr>
                    <td style="padding: 8px 0; color: #474848;"><strong>Surcharges & Custom Accessories:</strong></td>
                    <td style="padding: 8px 0; text-align: right;">₦${formattedNgn(surchargesTotalNgn)} (≈ $${formattedUsd(surchargesTotalNgn)})</td>
                </tr>
                ` : ''}
                ${details.isDeal ? (discountNgn > 0 ? `
                <tr>
                    <td style="padding: 8px 0; color: #e11d48;"><strong>Deal Discount (${discountPercentage}% Off):</strong></td>
                    <td style="padding: 8px 0; text-align: right; color: #e11d48; font-weight: bold;">-₦${formattedNgn(discountNgn)} (≈ -$${formattedUsd(discountNgn)})</td>
                </tr>
                ` : '') : discountNgn > 0 ? `
                <tr>
                    <td style="padding: 8px 0; color: #474848; font-weight: bold; color: #049f82;"><strong>Standard Catalog Subtotal:</strong></td>
                    <td style="padding: 8px 0; text-align: right; font-weight: bold;">₦${formattedNgn(standardWithSurchargesNgn)} (≈ $${formattedUsd(standardWithSurchargesNgn)})</td>
                </tr>
                <tr>
                    <td style="padding: 8px 0; color: #e11d48;"><strong>Special Discount Offered (${discountPercentage}% Off):</strong></td>
                    <td style="padding: 8px 0; text-align: right; color: #e11d48; font-weight: bold;">-₦${formattedNgn(discountNgn)} (≈ -$${formattedUsd(discountNgn)})</td>
                </tr>
                ` : ''}
                ${details.isDeal ? `
                <tr>
                    <td style="padding: 8px 0; color: #047857; font-weight: bold;"><strong>Deal Total:</strong></td>
                    <td style="padding: 8px 0; text-align: right; color: #047857; font-weight: bold;">₦${formattedNgn(dealBaseTotalNgn)} (≈ $${formattedUsd(dealBaseTotalNgn)})</td>
                </tr>
                ` : ''}
                <tr style="border-top: 1px solid #049f82; font-weight: bold; font-size: 1.1rem;">
                    <td style="padding: 12px 0; color: #131313;">${details.isDeal ? 'Final Amount Due:' : 'Total Investment:'}</td>
                    <td style="padding: 12px 0; text-align: right; color: #049f82;">₦${formattedNgn(pricing.totalCapExNgn)} (≈ $${formattedUsd(pricing.totalCapExNgn)})</td>
                </tr>
            </table>

            ${details.notes || customEmailMessage ? `
            <h3 style="color: #049f82; border-bottom: 1px solid #ddfdf7; padding-bottom: 5px; margin-top: 25px;">3. Design Notes & Custom Memo</h3>
            <div style="background-color: #f1fbf9; border-left: 4px solid #049f82; padding: 15px; border-radius: 6px; margin-bottom: 25px;">
                ${details.notes ? `
                    <p style="margin: 0 0 8px 0; font-size: 0.95rem; color: #131313;"><strong>Design Notes:</strong></p>
                    <p style="margin: 0 0 15px 0; font-size: 0.9rem; color: #474848; line-height: 1.5; font-style: italic;">"${details.notes}"</p>
                ` : ''}
                ${customEmailMessage ? `
                    <p style="margin: 0 0 8px 0; font-size: 0.95rem; color: #131313;"><strong>Administrator Memo:</strong></p>
                    <p style="margin: 0; font-size: 0.9rem; color: #474848; line-height: 1.5; font-style: italic;">"${customEmailMessage.replace(/\n/g, '<br>')}"</p>
                ` : ''}
            </div>
            ` : ''}

            <div style="text-align: center; margin: 35px 0;">
                <a href="https://swiphtgreen.com/configure.html?email=${encodeURIComponent(email)}" style="background-color: #049f82; color: #fafbfb; padding: 14px 28px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">
                    View & Modify Configuration
                </a>
            </div>

            <p style="color: #474848; font-size: 0.85rem; line-height: 1.5; background-color: #ddfdf7; padding: 12px; border-radius: 6px; border-left: 4px solid #0afacd;">
                <strong>Booking Virtual Appointment:</strong> If you have booked a virtual technical survey slot, please check your calendar for the invite link or watch for a confirmation email.
            </p>

            <hr style="border: 0; border-top: 1px solid #ddfdf7; margin: 30px 0;" />
            <p style="color: #474848; font-size: 0.75rem; text-align: center; margin: 0;">
                For any questions or adjustments, contact us at swiphtgreen@gmail.com.<br>
                © 2026 SwiphtGreen. All rights reserved.
            </p>
        </div>
    `;

    // Generate and attach dynamic invoice PDF (only if standard or approved)
    let attachment = [];
    if (type !== 'DRAFT' && type !== 'DENIED') {
        try {
            const pdfBuffer = await generateInvoicePdf(details, nameToUse, email);
            attachment.push({
                name: `SwiphtGreen_Invoice_${details.configId || 'Quote'}.pdf`,
                content: pdfBuffer.toString('base64')
            });
        } catch (pdfErr) {
            console.error('[EmailService] Failed to generate PDF invoice attachment:', pdfErr);
        }
    }

    let subject = `Your SwiphtGreen Solar Quote: ₦${formattedNgn(pricing.totalCapExNgn)}`;
    if (type === 'DRAFT') {
        subject = `SwiphtGreen Solar Design Draft Proposal Under Review (ID: ${details.configId || 'Quote'})`;
    } else if (type === 'APPROVED') {
        subject = `Your SwiphtGreen Solar Proposal Approved! (Invoice: ₦${formattedNgn(pricing.totalCapExNgn)})`;
    } else if (type === 'DENIED') {
        subject = `SwiphtGreen Proposal Update Required (ID: ${details.configId || 'Quote'})`;
    }

    return sendEmail({
        to: [{ email }],
        subject,
        htmlContent,
        attachment
    });
}

function generateIcsFileContent(email, startIsoString, hangoutLink = null) {
    const startTime = new Date(startIsoString);
    const endTime = new Date(startTime.getTime() + 60 * 60 * 1000); // 1 hour duration

    const formatDateIcs = (d) => {
        const y = d.getUTCFullYear();
        const m = String(d.getUTCMonth() + 1).padStart(2, '0');
        const day = String(d.getUTCDate()).padStart(2, '0');
        const h = String(d.getUTCHours()).padStart(2, '0');
        const min = String(d.getUTCMinutes()).padStart(2, '0');
        const s = String(d.getUTCSeconds()).padStart(2, '0');
        return `${y}${m}${day}T${h}${min}${s}Z`;
    };

    const stamp = formatDateIcs(new Date());
    const start = formatDateIcs(startTime);
    const end = formatDateIcs(endTime);
    const uid = `swiphtgreen-survey-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}@swiphtgreen.com`;
    const location = hangoutLink || 'Google Meet Video Call';
    const description = hangoutLink
        ? `Virtual technical survey and negotiation session for your SwiphtGreen Solar installation. Join Google Meet: ${hangoutLink}`
        : `Virtual technical survey and negotiation session for your SwiphtGreen Solar installation. Customer: ${email}`;

    return [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//SwiphtGreen//Solar Survey Booking//EN',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        'BEGIN:VEVENT',
        `UID:${uid}`,
        `DTSTAMP:${stamp}`,
        `DTSTART:${start}`,
        `DTEND:${end}`,
        'SUMMARY:SwiphtGreen Virtual Solar Survey & Negotiation',
        `DESCRIPTION:${description}`,
        `LOCATION:${location}`,
        'STATUS:CONFIRMED',
        'SEQUENCE:0',
        'END:VEVENT',
        'END:VCALENDAR'
    ].join('\r\n');
}

async function sendBookingConfirmationEmail(email, startIsoString, options = {}) {
    const startTime = new Date(startIsoString);
    const hours = (startTime.getUTCHours() + 1) % 24;
    const formattedTime = `${hours > 12 ? hours - 12 : hours}:00 ${hours >= 12 ? 'PM' : 'AM'} WAT`;
    
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    
    const formattedDate = `${dayNames[startTime.getUTCDay()]}, ${startTime.getUTCDate()} ${monthNames[startTime.getUTCMonth()]} ${startTime.getUTCFullYear()}`;

    const hangoutLink = options && options.hangoutLink ? options.hangoutLink : null;
    const icsContent = generateIcsFileContent(email, startIsoString, hangoutLink);
    const icsBase64 = Buffer.from(icsContent).toString('base64');

    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddfdf7; border-radius: 8px; background-color: #fafbfb; color: #131313;">
            <div style="text-align: center; border-bottom: 2px solid #049f82; padding-bottom: 15px; margin-bottom: 25px;">
                <h1 style="color: #049f82; margin: 0;">SwiphtGreen</h1>
                <p style="color: #474848; font-size: 0.9rem; margin: 5px 0 0 0;">Virtual Survey Booking Confirmed</p>
            </div>
            
            <p style="font-size: 1rem; line-height: 1.6; color: #474848;">
                Hello,
            </p>
            <p style="font-size: 1rem; line-height: 1.6; color: #474848;">
                Your virtual technical survey and solar price negotiation appointment has been successfully scheduled on our master Google Calendar.
            </p>
            
            <div style="background-color: #ddfdf7; padding: 15px; border-radius: 8px; border-left: 4px solid #0afacd; margin: 25px 0;">
                <p style="margin: 0 0 8px 0; font-size: 1rem; color: #131313;"><strong>Appointment Details:</strong></p>
                <p style="margin: 0 0 6px 0; font-size: 0.95rem; color: #474848;">📅 <strong>Date:</strong> ${formattedDate}</p>
                <p style="margin: 0 0 6px 0; font-size: 0.95rem; color: #474848;">⏰ <strong>Time:</strong> ${formattedTime}</p>
                <p style="margin: 0; font-size: 0.95rem; color: #474848;">📍 <strong>Platform:</strong> Google Meet Video Call</p>
            </div>

            ${hangoutLink ? `
            <div style="background-color: #ffffff; border: 1.5px solid #049f82; border-radius: 8px; padding: 18px; text-align: center; margin: 25px 0;">
                <p style="margin: 0 0 10px 0; font-size: 0.95rem; font-weight: 700; color: #131313;">Your Google Meet Video Link:</p>
                <a href="${hangoutLink}" target="_blank" style="display: inline-block; background-color: #049f82; color: #ffffff; text-decoration: none; font-weight: 700; padding: 12px 24px; border-radius: 6px; font-size: 0.95rem; letter-spacing: 0.3px;">Join Google Meet</a>
                <p style="margin: 10px 0 0 0; font-size: 0.8rem; color: #474848;">Direct URL: <a href="${hangoutLink}" target="_blank" style="color: #049f82;">${hangoutLink}</a></p>
            </div>
            ` : ''}

            <div style="background-color: #fffbeb; border: 1px solid #fef3c7; border-left: 4px solid #f59e0b; padding: 12px 15px; border-radius: 6px; margin: 20px 0;">
                <p style="margin: 0; font-size: 0.85rem; color: #92400e; line-height: 1.5;">
                    ⚠️ <strong>Important Next Step:</strong> A Google Calendar invite has also been dispatched to your email. Please open the calendar invitation and select <strong>'Yes'</strong> to accept the meeting so our technical lead knows you have confirmed your slot.
                </p>
            </div>

            <p style="font-size: 0.95rem; line-height: 1.6; color: #474848;">
                We have attached a calendar invitation (<strong>survey-appointment.ics</strong>) to this email. You can open or double-click the attachment on your phone or computer to automatically add this meeting directly to your personal calendar (Google Calendar, Apple Calendar, or Outlook).
            </p>

            <hr style="border: 0; border-top: 1px solid #ddfdf7; margin: 30px 0;" />
            <p style="color: #474848; font-size: 0.75rem; text-align: center; margin: 0;">
                For any changes or questions, please reply directly to this email or reach us at swiphtgreen@gmail.com.<br>
                © 2026 SwiphtGreen. All rights reserved.
            </p>
        </div>
    `;

    return sendEmail({
        to: [{ email }],
        subject: `Confirmed: SwiphtGreen Virtual Survey on ${formattedDate} at ${formattedTime}`,
        htmlContent,
        attachment: [
            {
                name: 'survey-appointment.ics',
                content: icsBase64
            }
        ]
    });
}

async function sendRSVPReminderEmail(email, details = {}) {
    const { startIsoString, hangoutLink, reminderNumber } = details;
    const startTime = new Date(startIsoString);
    const hours = (startTime.getUTCHours() + 1) % 24;
    const formattedTime = `${hours > 12 ? hours - 12 : hours}:00 ${hours >= 12 ? 'PM' : 'AM'} WAT`;
    
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    
    const formattedDate = `${dayNames[startTime.getUTCDay()]}, ${startTime.getUTCDate()} ${monthNames[startTime.getUTCMonth()]} ${startTime.getUTCFullYear()}`;

    const icsContent = generateIcsFileContent(email, startIsoString, hangoutLink);
    const icsBase64 = Buffer.from(icsContent).toString('base64');

    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddfdf7; border-radius: 8px; background-color: #fafbfb; color: #131313;">
            <div style="text-align: center; border-bottom: 2px solid #049f82; padding-bottom: 15px; margin-bottom: 25px;">
                <h1 style="color: #049f82; margin: 0;">SwiphtGreen</h1>
                <p style="color: #474848; font-size: 0.9rem; margin: 5px 0 0 0;">Virtual Survey Reminder — Action Required</p>
            </div>
            
            <p style="font-size: 1rem; line-height: 1.6; color: #474848;">
                Hello,
            </p>
            <p style="font-size: 1rem; line-height: 1.6; color: #474848;">
                This is a friendly reminder regarding your upcoming virtual technical solar survey and price negotiation session with the SwiphtGreen team.
            </p>
            
            <div style="background-color: #ddfdf7; padding: 15px; border-radius: 8px; border-left: 4px solid #0afacd; margin: 25px 0;">
                <p style="margin: 0 0 8px 0; font-size: 1rem; color: #131313;"><strong>Session Details:</strong></p>
                <p style="margin: 0 0 6px 0; font-size: 0.95rem; color: #474848;">📅 <strong>Date:</strong> ${formattedDate}</p>
                <p style="margin: 0 0 6px 0; font-size: 0.95rem; color: #474848;">⏰ <strong>Time:</strong> ${formattedTime}</p>
                <p style="margin: 0; font-size: 0.95rem; color: #474848;">📍 <strong>Platform:</strong> Google Meet</p>
            </div>

            <div style="background-color: #fffbeb; border: 1.5px solid #f59e0b; padding: 15px; border-radius: 8px; margin: 25px 0;">
                <p style="margin: 0 0 8px 0; font-size: 0.95rem; font-weight: 700; color: #92400e;">Action Required: Accept Calendar Invite</p>
                <p style="margin: 0; font-size: 0.9rem; color: #78350f; line-height: 1.5;">
                    Our records show that your Google Calendar invitation has not yet been accepted. Please open the calendar invitation in your email or calendar app and click <strong>'Yes'</strong> to accept the meeting. This ensures your slot is secured and our technical lead is ready.
                </p>
            </div>

            ${hangoutLink ? `
            <div style="background-color: #ffffff; border: 1px solid #049f82; border-radius: 8px; padding: 15px; text-align: center; margin: 20px 0;">
                <p style="margin: 0 0 10px 0; font-size: 0.9rem; font-weight: 600; color: #131313;">Direct Meeting Link:</p>
                <a href="${hangoutLink}" target="_blank" style="display: inline-block; background-color: #049f82; color: #ffffff; text-decoration: none; font-weight: 700; padding: 10px 20px; border-radius: 6px; font-size: 0.95rem;">Join Google Meet</a>
                <p style="margin: 8px 0 0 0; font-size: 0.8rem; color: #474848;"><a href="${hangoutLink}" target="_blank" style="color: #049f82;">${hangoutLink}</a></p>
            </div>
            ` : ''}

            <p style="font-size: 0.9rem; line-height: 1.6; color: #474848; margin-top: 15px;">
                You can also open the attached <strong>survey-appointment.ics</strong> file on your device to immediately add and confirm the appointment.
            </p>

            <hr style="border: 0; border-top: 1px solid #ddfdf7; margin: 30px 0;" />
            <p style="color: #474848; font-size: 0.75rem; text-align: center; margin: 0;">
                Need to reschedule? Reply directly to this email or reach us at swiphtgreen@gmail.com.<br>
                © 2026 SwiphtGreen. All rights reserved.
            </p>
        </div>
    `;

    return sendEmail({
        to: [{ email }],
        subject: `Action Required: Please accept your SwiphtGreen Virtual Survey Invite (${formattedDate})`,
        htmlContent,
        attachment: [
            {
                name: 'survey-appointment.ics',
                content: icsBase64
            }
        ]
    });
}

async function generateReceiptPdf(details, customerName, email) {
    // Dynamically trigger font caching layer
    await ensureFontsExist();

    return new Promise((resolve, reject) => {
        try {
            const doc = new PDFDocument({ margin: 50 });
            const chunks = [];

            doc.on('data', (chunk) => chunks.push(chunk));
            doc.on('end', () => resolve(Buffer.concat(chunks)));
            doc.on('error', (err) => reject(err));

            const fontsAvailable = fs.existsSync(fontPath) && fs.existsSync(fontBoldPath);
            if (fontsAvailable) {
                doc.registerFont('DejaVuSans', fontPath);
                doc.registerFont('DejaVuSansBold', fontBoldPath);
                doc.font('DejaVuSans');
            } else {
                doc.font('Helvetica');
            }

            const fontReg = fontsAvailable ? 'DejaVuSans' : 'Helvetica';
            const fontBold = fontsAvailable ? 'DejaVuSansBold' : 'Helvetica-Bold';

            // 1. SwiphtGreen Logo (Letterhead)
            const primaryLogoPath = path.resolve(__dirname, '../public/swiphtgreen-logo.png');
            const fallbackLogoPath = path.resolve(__dirname, '../Logos/Swipht Green Logo.png');
            const logoPath = fs.existsSync(primaryLogoPath) ? primaryLogoPath : (fs.existsSync(fallbackLogoPath) ? fallbackLogoPath : null);
            if (logoPath) {
                doc.image(logoPath, 50, 45, { width: 120 });
            } else {
                doc.fillColor('#049f82')
                   .font(fontBold)
                   .fontSize(20)
                   .text('SwiphtGreen', 50, 50);
            }

            // 2. Letterhead Info (Top Right)
            doc.fillColor('#474848')
               .font(fontBold)
               .fontSize(18)
               .text('OFFICIAL RECEIPT', 300, 50, { align: 'right' });

            doc.font(fontReg)
               .fontSize(9)
               .fillColor('#474848')
               .text('SwiphtGreen Energy Ltd.', 300, 72, { align: 'right' })
               .text('swiphtgreen@gmail.com', 300, 85, { align: 'right' })
               .text('www.swiphtgreen.com', 300, 98, { align: 'right' });

            // Draw a subtle horizontal divider line
            doc.strokeColor('#ddfdf7')
               .lineWidth(1)
               .moveTo(50, 130)
               .lineTo(550, 130)
               .stroke();

            // 3. Customer & Receipt Metadata
            const configId = details.configId || 'N/A';
            const receiptDetails = details.receiptDetails || {};
            const paymentDate = receiptDetails.paymentDate || 'N/A';
            const amountPaid = receiptDetails.amountPaid || 0;
            const commencementDate = receiptDetails.commencementDate || 'N/A';
            const receiptNumber = receiptDetails.receiptNumber || null;
            const receiptIssuedAt = receiptDetails.receiptIssuedAt || null;

            doc.fillColor('#131313')
               .font(fontBold)
               .fontSize(10)
               .text('CLIENT DETAILS', 50, 150)
               .font(fontReg)
               .fillColor('#474848')
               .text(`Name: ${customerName || 'Customer'}`, 50, 165)
               .text(`Email: ${email}`, 50, 178);

            doc.fillColor('#131313')
               .font(fontBold)
               .fontSize(10)
               .text('PAYMENT DETAILS', 300, 150)
               .font(fontReg)
               .fillColor('#474848');

            if (receiptNumber) {
                // NEW ISSUANCE ONLY: Unique audit receipt number, full WAT timestamp, and DD-MM-YYYY dates
                const formattedPaymentDate = formatLagosDateOnly(paymentDate);
                const formattedCommencement = formatLagosDateOnly(commencementDate);
                const formattedIssued = formatLagosDateTime(receiptIssuedAt);

                doc.text(`Receipt #: ${receiptNumber}`, 300, 162)
                   .text(`Proposal ID: ${configId}`, 300, 174)
                   .text(`Issued: ${formattedIssued}`, 300, 186)
                   .text(`Payment Date: ${formattedPaymentDate}`, 300, 198)
                   .text(`Amount Paid: ₦${Math.round(amountPaid).toLocaleString('en-NG')}`, 300, 210)
                   .text(`Project Commencement: ${formattedCommencement}`, 300, 222)
                   .text('Status: PAID', 300, 234);
            } else {
                // PAST / HISTORICAL RECEIPTS: Preserve 100% exact existing audit layout
                doc.text(`Proposal ID: ${configId}`, 300, 165)
                   .text(`Payment Date: ${paymentDate}`, 300, 178)
                   .text(`Amount Paid: ₦${Math.round(amountPaid).toLocaleString('en-NG')}`, 300, 191)
                   .text(`Project Commencement: ${commencementDate}`, 300, 204)
                   .text('Status: PAID', 300, 217);
            }

            // Divider - moved down slightly for new receipt issuance to accommodate extra lines
            const dividerY = receiptNumber ? 248 : 235;
            doc.strokeColor('#ddfdf7')
               .lineWidth(1)
               .moveTo(50, dividerY)
               .lineTo(550, dividerY)
               .stroke();

            // 4. System Specifications Table Header
            const tableHeaderY = receiptNumber ? 260 : 250;
            doc.fillColor('#131313')
               .font(fontBold)
               .fontSize(11)
               .text('SYSTEM SPECIFICATIONS & HARDWARE', 50, tableHeaderY);

            // Simple table
            let y = receiptNumber ? 285 : 275;
            doc.fillColor('#049f82')
               .font(fontBold)
               .fontSize(9)
               .text('Component Description', 55, y)
               .text('Qty', 380, y, { width: 40, align: 'center' })
               .text('Rating / Type', 440, y, { width: 100, align: 'right' });

            doc.strokeColor('#049f82')
               .lineWidth(1.5)
               .moveTo(50, y + 14)
               .lineTo(550, y + 14)
               .stroke();

            y += 22;
            doc.font(fontReg).fontSize(9.5).fillColor('#131313');

            // Panels Row
            doc.text('Solar Panels: Jinko 530W Premium Mono', 55, y)
               .text(`${details.specs.panelCount}`, 380, y, { width: 40, align: 'center' })
               .text(`${details.specs.panelWattage}W`, 440, y, { width: 100, align: 'right' });

            y += 18;
            // Inverter Row
            doc.text('Inverter: Hybrid Smart Inverter', 55, y)
               .text(`${details.specs.inverterCount}`, 380, y, { width: 40, align: 'center' })
               .text(`${details.specs.inverterModel}`, 440, y, { width: 100, align: 'right' });

            y += 18;
            // Batteries Row
            if (details.specs.battery15kwhCount > 0) {
                doc.text('Battery: SwiphtGreen Lithium 15kWh Module', 55, y)
                   .text(`${details.specs.battery15kwhCount}`, 380, y, { width: 40, align: 'center' })
                   .text('15kWh', 440, y, { width: 100, align: 'right' });
                y += 18;
            }
            if (details.specs.battery5kwhCount > 0) {
                doc.text('Battery: SwiphtGreen Lithium 5kWh Module', 55, y)
                   .text(`${details.specs.battery5kwhCount}`, 380, y, { width: 40, align: 'center' })
                   .text('5kWh', 440, y, { width: 100, align: 'right' });
                y += 18;
            }
            if (!details.specs.battery15kwhCount && !details.specs.battery5kwhCount) {
                doc.text('Battery Storage: No battery modules configured', 55, y)
                   .text('0', 380, y, { width: 40, align: 'center' })
                   .text('-', 440, y, { width: 100, align: 'right' });
                y += 18;
            }

            // Draw Specs Border Box
            doc.strokeColor('#ddfdf7')
               .lineWidth(1)
               .moveTo(50, 270)
               .lineTo(550, 270)
               .lineTo(550, y)
               .lineTo(50, y)
               .lineTo(50, 270)
               .stroke();

            y += 20;

            // 5. Performance Metrics
            doc.fillColor('#131313')
               .font(fontBold)
               .fontSize(10)
               .text('SYSTEM PERFORMANCE METRICS', 50, y);

            y += 18;
            doc.font(fontReg).fontSize(9).fillColor('#474848')
               .text(`Total Solar Array Size: ${details.systemMetrics.pv_kWp} kWp`, 55, y)
               .text(`Estimated Daily Solar Yield: ${details.systemMetrics.daily_generation_kWh} kWh / day`, 300, y);

            y += 26;

            // 6. Financial Summary Box
            doc.fillColor('#049f82')
               .rect(50, y, 500, 100)
               .fill();

            doc.fillColor('#fafbfb');
            doc.font(fontBold).fontSize(11).text('FINANCIAL SUMMARY & PAYMENT', 65, y + 12);

            const rate = details.pricing.usdRate || 1500;
            const formattedNgn = (val) => Math.round(val).toLocaleString('en-NG');
            const formattedUsd = (val) => Math.round(val / rate).toLocaleString('en-US');

            doc.font(fontReg).fontSize(9)
               .text(`Total Solar System Investment:`, 65, y + 36)
               .text(`₦${formattedNgn(details.pricing.totalCapExNgn)}  (≈ $${formattedUsd(details.pricing.totalCapExNgn)})`, 300, y + 36, { align: 'right', width: 235 });

            doc.text(`Amount Paid (Confirming Receipt):`, 65, y + 51)
               .text(`₦${formattedNgn(amountPaid)}  (≈ $${formattedUsd(amountPaid)})`, 300, y + 51, { align: 'right', width: 235 });

            doc.strokeColor('#fafbfb')
               .lineWidth(0.5)
               .moveTo(65, y + 68)
               .lineTo(535, y + 68)
               .stroke();

            const balanceRemaining = Math.max(0, details.pricing.totalCapExNgn - amountPaid);
            doc.font(fontBold).fontSize(11.5)
               .text(`Balance Due:`, 65, y + 76)
               .text(`₦${formattedNgn(balanceRemaining)}  (≈ $${formattedUsd(balanceRemaining)})`, 300, y + 76, { align: 'right', width: 235 });

            y += 115;

            // Support & Contact fine-print footer notes
            doc.strokeColor('#ddfdf7')
               .lineWidth(0.5)
               .moveTo(50, y)
               .lineTo(550, y)
               .stroke();

            y += 10;
            doc.font(fontBold)
               .fontSize(8)
               .fillColor('#131313')
               .text('NEXT STEPS & SUPPORT:', 50, y);
            
            y += 12;
            doc.font(fontReg)
               .fontSize(8)
               .fillColor('#474848')
               .text(`Your clean energy project is scheduled to commence on ${commencementDate}. Our procurement and technical teams will contact you before this date to coordinate delivery and layout details.`, 50, y, { width: 500 });

            y += 28;
            doc.fontSize(8.5)
               .fillColor('#049f82')
               .font(fontBold)
               .text('Thank you for your payment and for choosing SwiphtGreen!', 50, y, { align: 'center' });

            doc.end();
        } catch (err) {
            reject(err);
        }
    });
}

async function sendReceiptEmail(email, details, customerName = null) {
    const { specs, pricing, systemMetrics, receiptDetails } = details;
    const rate = pricing.usdRate || 1500;
    const formattedNgn = (val) => Math.round(val).toLocaleString('en-NG');
    const formattedUsd = (val) => Math.round(val / rate).toLocaleString('en-US');

    let nameToUse = customerName || details.customerName || '';
    if (!nameToUse) {
        const localPart = email.split('@')[0];
        const segment = localPart.split(/[._-]/)[0];
        nameToUse = segment.charAt(0).toUpperCase() + segment.slice(1);
    }

    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddfdf7; border-radius: 8px; background-color: #fafbfb; color: #131313;">
            <div style="text-align: center; border-bottom: 2px solid #049f82; padding-bottom: 15px; margin-bottom: 25px;">
                <h1 style="color: #049f82; margin: 0;">SwiphtGreen</h1>
                <p style="color: #474848; font-size: 0.9rem; margin: 5px 0 0 0;">Official Payment Receipt</p>
            </div>
            
            <p style="font-size: 1rem; line-height: 1.6; color: #474848;">
                Hello ${nameToUse},
            </p>
            <p style="font-size: 1rem; line-height: 1.6; color: #474848;">
                Thank you for your payment. We have successfully processed your transaction and issued your official payment receipt for Proposal ID: <strong>${details.configId}</strong>.
            </p>

            <div style="background-color: #ddfdf7; padding: 18px; border-radius: 8px; border-left: 4px solid #0afacd; margin: 22px 0;">
                <h4 style="margin: 0 0 10px 0; color: #131313; font-size: 1rem;">Payment & Project Schedule:</h4>
                <p style="margin: 0 0 6px 0; font-size: 0.95rem; color: #474848;">💰 <strong>Amount Paid:</strong> ₦${formattedNgn(receiptDetails.amountPaid)} (≈ $${formattedUsd(receiptDetails.amountPaid)})</p>
                <p style="margin: 0 0 6px 0; font-size: 0.95rem; color: #474848;">📅 <strong>Payment Date:</strong> ${receiptDetails.paymentDate}</p>
                <p style="margin: 0; font-size: 0.95rem; color: #474848;">🚀 <strong>Project Commencement Date:</strong> ${receiptDetails.commencementDate}</p>
            </div>

            <h3 style="color: #049f82; border-bottom: 1px solid #ddfdf7; padding-bottom: 5px; margin-top: 25px;">System Specifications</h3>
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
                <tr>
                    <td style="padding: 8px 0; color: #474848;"><strong>Solar Panels:</strong></td>
                    <td style="padding: 8px 0; text-align: right;">${specs.panelCount} x Jinko 530W Premium Mono</td>
                </tr>
                <tr>
                    <td style="padding: 8px 0; color: #474848;"><strong>Inverter:</strong></td>
                    <td style="padding: 8px 0; text-align: right;">${specs.inverterCount} x ${specs.inverterModel} Hybrid Smart Inverter</td>
                </tr>
                <tr>
                    <td style="padding: 8px 0; color: #474848;"><strong>Battery Capacity:</strong></td>
                    <td style="padding: 8px 0; text-align: right;">
                        ${specs.battery15kwhCount > 0 ? `${specs.battery15kwhCount} x 15kWh Premium Lithium Module` : ''}
                        ${specs.battery15kwhCount > 0 && specs.battery5kwhCount > 0 ? '<br>' : ''}
                        ${specs.battery5kwhCount > 0 ? `${specs.battery5kwhCount} x 5kWh Lithium Module` : ''}
                        ${specs.battery5kwhCount === 0 && specs.battery15kwhCount === 0 ? 'No battery storage' : ''}
                    </td>
                </tr>
                <tr>
                    <td style="padding: 8px 0; color: #474848;"><strong>Total Solar Array:</strong></td>
                    <td style="padding: 8px 0; text-align: right;">${systemMetrics.pv_kWp} kWp</td>
                </tr>
            </table>

            <p style="font-size: 0.95rem; line-height: 1.6; color: #474848; margin-top: 15px;">
                We have attached your official PDF receipt (<strong>SwiphtGreen_Receipt_${details.configId}.pdf</strong>) to this email. Our engineering team is currently coordinating logistics and will reach out to you prior to the project commencement date to finalize the installation schedule.
            </p>

            <hr style="border: 0; border-top: 1px solid #ddfdf7; margin: 30px 0;" />
            <p style="color: #474848; font-size: 0.75rem; text-align: center; margin: 0;">
                If you have any questions, please reply directly to this email or reach us at swiphtgreen@gmail.com.<br>
                © 2026 SwiphtGreen. All rights reserved.
            </p>
        </div>
    `;

    let attachment = [];
    try {
        const pdfBuffer = await generateReceiptPdf(details, nameToUse, email);
        attachment.push({
            name: `SwiphtGreen_Receipt_${details.configId}.pdf`,
            content: pdfBuffer.toString('base64')
        });
    } catch (pdfErr) {
        console.error('[EmailService] Failed to generate PDF receipt attachment:', pdfErr);
    }

    return sendEmail({
        to: [{ email }],
        subject: `Payment Receipt Confirmed: SwiphtGreen Solar (Proposal ID: ${details.configId})`,
        htmlContent,
        attachment
    });
}

async function sendInvestorPledgeEmail(email, data) {
    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddfdf7; border-radius: 8px; background-color: #fafbfb;">
            <div style="text-align: center; margin-bottom: 20px;">
                <h1 style="color: #049f82; margin: 0;">SwiphtGreen</h1>
                <p style="color: #474848; font-size: 0.9rem; margin-top: 5px;">Solar Crowd-Investment Portal</p>
            </div>
            <h2 style="color: #131313; text-align: center; margin-bottom: 24px;">Pledge Commitment Recorded!</h2>
            <p style="color: #474848; font-size: 1rem; line-height: 1.6;">
                Dear <strong>${data.fullName}</strong>,
            </p>
            <p style="color: #474848; font-size: 1rem; line-height: 1.6;">
                Thank you for pledging to invest in the SwiphtGreen Solar Crowd-Investment initiative. We have successfully recorded your commitment of <strong>₦${parseFloat(data.pledgeAmount).toLocaleString('en-NG')}</strong>.
            </p>
            
            <div style="background-color: #f0fdf4; border: 1px solid #16a34a; padding: 20px; border-radius: 8px; margin: 20px 0;">
                <h3 style="color: #16a34a; margin-top: 0; margin-bottom: 12px; font-size: 1.1rem;"><i class="fas fa-university"></i> Dynamic Payment & Transfer Instructions</h3>
                <p style="margin: 0 0 10px 0; color: #474848; font-size: 0.9rem; line-height: 1.4;">
                    To complete your solar crowd-investment and lock in your profit share %, please make a direct bank transfer of your exact pledged amount of <strong>₦${parseFloat(data.pledgeAmount).toLocaleString('en-NG')}</strong> to our official corporate account:
                </p>
                <div style="background-color: #ffffff; border: 1px dashed #16a34a; padding: 12px 15px; border-radius: 6px; font-family: monospace; font-size: 0.95rem; color: #131313;">
                    <div style="margin-bottom: 4px;"><strong>Bank Name:</strong> Kuda Microfinance Bank</div>
                    <div style="margin-bottom: 4px;"><strong>Account Name:</strong> SwiphtGreen Technology Limited</div>
                    <div style="margin-bottom: 4px;"><strong>Account Number:</strong> 3000936821</div>
                    <div><strong>Reference:</strong> ${data.invId}</div>
                </div>
                <p style="margin: 10px 0 0 0; color: #474848; font-size: 0.8rem; font-style: italic;">
                    *Please use your Investor ID (${data.invId}) as the payment description or transaction reference if possible.
                </p>
            </div>

            <div style="background-color: #ddfdf7; border: 1px solid #0afacd; padding: 15px; border-radius: 8px; margin: 20px 0;">
                <h3 style="color: #049f82; margin-top: 0; margin-bottom: 10px; font-size: 1rem;">Your Investment & Payout Profile</h3>
                <p style="margin: 5px 0; color: #131313; font-size: 0.9rem;"><strong>Investor ID:</strong> ${data.invId}</p>
                <p style="margin: 5px 0; color: #131313; font-size: 0.9rem;"><strong>Your Payout Bank:</strong> ${data.bankName}</p>
                <p style="margin: 5px 0; color: #131313; font-size: 0.9rem;"><strong>Your Payout Account:</strong> ${data.accountNumber}</p>
                <p style="margin: 5px 0; color: #131313; font-size: 0.9rem;"><strong>Status:</strong> Pending Verification</p>
            </div>
            
            <p style="color: #474848; font-size: 1rem; line-height: 1.6;">
                Once your transfer is received, our financial audit team will confirm and activate your slot inside our confirmed Investment Ledger. You will then be able to track performance and payouts dynamically inside your dashboard portal.
            </p>
            <hr style="border: 0; border-top: 1px solid #ddfdf7; margin: 30px 0;" />
            <p style="color: #474848; font-size: 0.75rem; text-align: center; margin: 0;">
                © 2026 SwiphtGreen. All rights reserved.
            </p>
        </div>
    `;
    return sendEmail({ to: email, subject: `Action Required: Complete your SwiphtGreen Solar Investment (${data.invId})`, htmlContent });
}

async function sendInvestorApprovalEmail(email, data) {
    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddfdf7; border-radius: 8px; background-color: #fafbfb;">
            <div style="text-align: center; margin-bottom: 20px;">
                <h1 style="color: #049f82; margin: 0;">SwiphtGreen</h1>
                <p style="color: #474848; font-size: 0.9rem; margin-top: 5px;">Solar Crowd-Investment Portal</p>
            </div>
            <h2 style="color: #131313; text-align: center; margin-bottom: 24px; color: #049f82;">Investment Account Approved!</h2>
            <p style="color: #474848; font-size: 1rem; line-height: 1.6;">
                Dear <strong>${data.fullName}</strong>,
            </p>
            <p style="color: #474848; font-size: 1rem; line-height: 1.6;">
                Congratulations! Your SwiphtGreen Solar Crowd-Investment account has been officially verified and approved.
            </p>
            <div style="background-color: #ddfdf7; border: 1px solid #0afacd; padding: 15px; border-radius: 8px; margin: 20px 0; text-align: center;">
                <span style="font-size: 1.1rem; font-weight: bold; color: #049f82;">
                    Investor Account Status: ACTIVE
                </span>
                <div style="margin-top: 5px; color: #131313;">ID: ${data.invId}</div>
            </div>
            <p style="color: #474848; font-size: 1rem; line-height: 1.6;">
                Your commitment has been added to our official Investment Ledger. You can now log into your SwiphtGreen account to track active campaigns, monitor your profit shares, and view payout logs in real-time.
            </p>
            <div style="text-align: center; margin: 25px 0;">
                <a href="https://swiphtgreen.com/configure.html" style="background-color: #049f82; color: #fff; padding: 12px 24px; border-radius: 6px; text-decoration: none; font-weight: bold; display: inline-block;">
                    Access Investor Portal
                </a>
            </div>
            <hr style="border: 0; border-top: 1px solid #ddfdf7; margin: 30px 0;" />
            <p style="color: #474848; font-size: 0.75rem; text-align: center; margin: 0;">
                © 2026 SwiphtGreen. All rights reserved.
            </p>
        </div>
    `;
    return sendEmail({ to: email, subject: `SwiphtGreen Investor Account Approved! (${data.invId})`, htmlContent });
}

async function sendInvestorPayoutEmail(email, data) {
    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddfdf7; border-radius: 8px; background-color: #fafbfb;">
            <div style="text-align: center; margin-bottom: 20px;">
                <h1 style="color: #049f82; margin: 0;">SwiphtGreen</h1>
                <p style="color: #474848; font-size: 0.9rem; margin-top: 5px;">Solar Crowd-Investment Portal</p>
            </div>
            <h2 style="color: #131313; text-align: center; margin-bottom: 24px; color: #16a34a;">Payout Disbursed Successfully!</h2>
            <p style="color: #474848; font-size: 1rem; line-height: 1.6;">
                Dear <strong>${data.fullName}</strong>,
            </p>
            <p style="color: #474848; font-size: 1rem; line-height: 1.6;">
                We are pleased to inform you that a payout has been disbursed to your registered bank account in accordance with your investment yields.
            </p>
            <div style="background-color: #f0fdf4; border: 1px solid #16a34a; padding: 15px; border-radius: 8px; margin: 20px 0;">
                <h3 style="color: #16a34a; margin-top: 0; margin-bottom: 10px;">Payout Receipt Details</h3>
                <p style="margin: 5px 0; color: #131313;"><strong>Disbursed Amount:</strong> ₦${parseFloat(data.amount).toLocaleString('en-NG')}</p>
                <p style="margin: 5px 0; color: #131313;"><strong>Investor ID:</strong> ${data.invId}</p>
                <p style="margin: 5px 0; color: #131313;"><strong>Disbursement Date:</strong> ${new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}</p>
            </div>
            <p style="color: #474848; font-size: 1rem; line-height: 1.6;">
                The funds have been transferred to your payout bank details. Please check your bank statement. You can track all historic disbursements on your investor dashboard.
            </p>
            <hr style="border: 0; border-top: 1px solid #ddfdf7; margin: 30px 0;" />
            <p style="color: #474848; font-size: 0.75rem; text-align: center; margin: 0;">
                © 2026 SwiphtGreen. All rights reserved.
            </p>
        </div>
    `;
    return sendEmail({ to: email, subject: `SwiphtGreen Investment Payout Confirmed! ₦${parseFloat(data.amount).toLocaleString('en-NG')}`, htmlContent });
}

async function sendGiftPowerConfirmationEmail(email, data) {
    const excerpt = data.projectSummary.length > 150 ? data.projectSummary.substring(0, 150) + '...' : data.projectSummary;
    const meetingDate = data.requestedTimeSlot ? new Date(data.requestedTimeSlot).toLocaleDateString('en-US', { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' WAT' : 'Pending Schedule';

    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddfdf7; border-radius: 8px; background-color: #fafbfb;">
            <div style="text-align: center; margin-bottom: 20px;">
                <h1 style="color: #049f82; margin: 0;">SwiphtGreen</h1>
                <p style="color: #474848; font-size: 0.9rem; margin-top: 5px;">Your independent power partner</p>
            </div>
            <h2 style="color: #131313; text-align: center; margin-bottom: 24px;">Project Details & Consultation Confirmed!</h2>
            <p style="color: #474848; font-size: 1rem; line-height: 1.6;">
                Dear ${data.fullName},
            </p>
            <p style="color: #474848; font-size: 1rem; line-height: 1.6;">
                Thank you for contacting SwiphtGreen regarding your <strong>Gift Power</strong> solar project. We are thrilled at the prospect of partnering with you to bring clean, reliable energy to those who need it most.
            </p>
            <div style="background-color: #ddfdf7; border-left: 4px solid #049f82; padding: 15px; margin: 20px 0; border-radius: 4px;">
                <h3 style="margin-top: 0; color: #131313; font-size: 1.05rem;">Submission Summary</h3>
                <p style="margin: 5px 0; color: #474848; font-size: 0.95rem;"><strong>Sponsor Type:</strong> ${data.sponsorType}</p>
                ${data.organizationName ? `<p style="margin: 5px 0; color: #474848; font-size: 0.95rem;"><strong>Organization:</strong> ${data.organizationName}</p>` : ''}
                <p style="margin: 5px 0; color: #474848; font-size: 0.95rem;"><strong>Project Location:</strong> ${data.location}</p>
                <p style="margin: 5px 0; color: #474848; font-size: 0.95rem;"><strong>Consultation Meeting:</strong> <strong style="color: #049f82;">${meetingDate}</strong></p>
                <p style="margin: 5px 0; color: #474848; font-size: 0.95rem;"><strong>Project Summary Excerpt:</strong></p>
                <p style="margin: 5px 0; color: #474848; font-size: 0.9rem; font-style: italic; line-height: 1.4; background-color: #fff; padding: 10px; border-radius: 4px; border: 1px solid #e2e8f0;">"${excerpt}"</p>
            </div>
            <p style="color: #474848; font-size: 1rem; line-height: 1.6;">
                Our engineering and design team is reviewing your project details. We look forward to speaking with you during your scheduled consultation slot: <strong>${meetingDate}</strong>.
            </p>
            <p style="color: #474848; font-size: 1rem; line-height: 1.6;">
                If you have any questions or immediate updates, please reply directly to this email.
            </p>
            <hr style="border: 0; border-top: 1px solid #ddfdf7; margin: 30px 0;" />
            <p style="color: #474848; font-size: 0.75rem; text-align: center; margin: 0;">
                © 2026 SwiphtGreen. All rights reserved.
            </p>
        </div>
    `;
    return sendEmail({ to: email, subject: "Your SwiphtGreen Gift Power Project & Consultation Confirmed!", htmlContent });
}

async function sendGiftPowerInternalNotificationEmail(adminEmail, data) {
    const meetingDate = data.requestedTimeSlot ? new Date(data.requestedTimeSlot).toLocaleDateString('en-US', { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' WAT' : 'Pending Schedule';
    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #fee2e2; border-radius: 8px; background-color: #fafbfb;">
            <div style="text-align: center; margin-bottom: 20px;">
                <h1 style="color: #dc2626; margin: 0;">SwiphtGreen Admin</h1>
                <p style="color: #474848; font-size: 0.9rem; margin-top: 5px;">New Gift Power Submission Alert</p>
            </div>
            <h2 style="color: #131313; text-align: center; margin-bottom: 24px;">New Lead Generated!</h2>
            <div style="background-color: #f1f5f9; border-left: 4px solid #474848; padding: 15px; margin: 20px 0; border-radius: 4px;">
                <h3 style="margin-top: 0; color: #131313; font-size: 1.05rem;">Sponsor & Project Details</h3>
                <p style="margin: 5px 0; color: #474848; font-size: 0.95rem;"><strong>Full Name:</strong> ${data.fullName}</p>
                <p style="margin: 5px 0; color: #474848; font-size: 0.95rem;"><strong>Email:</strong> ${data.email}</p>
                <p style="margin: 5px 0; color: #474848; font-size: 0.95rem;"><strong>Sponsor Type:</strong> ${data.sponsorType}</p>
                ${data.organizationName ? `<p style="margin: 5px 0; color: #474848; font-size: 0.95rem;"><strong>Organization:</strong> ${data.organizationName}</p>` : ''}
                <p style="margin: 5px 0; color: #474848; font-size: 0.95rem;"><strong>Project Location:</strong> ${data.location}</p>
                <p style="margin: 5px 0; color: #474848; font-size: 0.95rem;"><strong>Scheduled Consultation:</strong> <strong style="color: #dc2626;">${meetingDate}</strong></p>
                <p style="margin: 10px 0 5px 0; color: #474848; font-size: 0.95rem;"><strong>Full Project Summary:</strong></p>
                <p style="margin: 5px 0; color: #474848; font-size: 0.9rem; line-height: 1.4; background-color: #fff; padding: 10px; border-radius: 4px; border: 1px solid #e2e8f0; white-space: pre-wrap;">${data.projectSummary}</p>
            </div>
            <p style="color: #474848; font-size: 1rem; line-height: 1.6; text-align: center;">
                Please log into the Admin panel or follow up directly with the sponsor to coordinate site assessment and setup.
            </p>
            <hr style="border: 0; border-top: 1px solid #fee2e2; margin: 30px 0;" />
            <p style="color: #474848; font-size: 0.75rem; text-align: center; margin: 0;">
                © 2026 SwiphtGreen Admin Console.
            </p>
        </div>
    `;
    return sendEmail({ to: adminEmail, subject: `[GIFT POWER LEAD] New project submission from ${data.fullName}`, htmlContent });
}

async function sendAdminDigestEmail(recipientEmail, events) {
    // 1. Separate events by severity
    const attentionEvents = events.filter(e => e.severity === 'attention');
    const infoEvents = events.filter(e => e.severity === 'info');

    // 2. Group info events by type
    const infoGrouped = {};
    infoEvents.forEach(e => {
        if (!infoGrouped[e.type]) {
            infoGrouped[e.type] = [];
        }
        infoGrouped[e.type].push(e);
    });

    let attentionHtml = '';
    if (attentionEvents.length > 0) {
        attentionHtml = `
            <div style="background-color: #fff5f5; border: 1px solid #feb2b2; padding: 15px; border-radius: 8px; margin-bottom: 25px;">
                <h3 style="color: #9b2c2c; margin: 0 0 10px 0; font-size: 1.1rem; border-bottom: 1px solid #feb2b2; padding-bottom: 5px;">
                    ⚠️ Needs Attention (${attentionEvents.length})
                </h3>
                <ul style="margin: 0; padding-left: 20px; color: #2d3748; line-height: 1.5; font-size: 0.95rem;">
        `;
        attentionEvents.forEach(e => {
            attentionHtml += `<li style="margin-bottom: 8px;"><strong>${e.summary}</strong> <span style="color: #718096; font-size: 0.8rem;">(${new Date(e.createdAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })})</span></li>`;
        });
        attentionHtml += `
                </ul>
            </div>
        `;
    }

    let infoHtml = '';
    if (infoEvents.length > 0) {
        infoHtml = `
            <div style="background-color: #f7fafc; border: 1px solid #e2e8f0; padding: 15px; border-radius: 8px; margin-bottom: 25px;">
                <h3 style="color: #2b6cb0; margin: 0 0 15px 0; font-size: 1.1rem; border-bottom: 1px solid #cbd5e0; padding-bottom: 5px;">
                    📈 New Activity (${infoEvents.length})
                </h3>
        `;
        
        Object.keys(infoGrouped).forEach(type => {
            const groupList = infoGrouped[type];
            // Format type beautifully: e.g. "gift_power_new" -> "Gift Power New"
            const prettyType = type.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
            
            infoHtml += `
                <div style="margin-bottom: 15px;">
                    <div style="font-weight: bold; color: #2d3748; font-size: 1rem; margin-bottom: 5px;">
                        ${prettyType} <span style="background-color: #edf2f7; color: #4a5568; padding: 2px 8px; border-radius: 12px; font-size: 0.8rem; margin-left: 5px;">${groupList.length}</span>
                    </div>
                    <ul style="margin: 0 0 10px 0; padding-left: 20px; color: #4a5568; line-height: 1.4; font-size: 0.9rem;">
            `;
            groupList.forEach(e => {
                infoHtml += `<li style="margin-bottom: 4px;">${e.summary}</li>`;
            });
            infoHtml += `
                    </ul>
                </div>
            `;
        });
        
        infoHtml += `
            </div>
        `;
    }

    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddfdf7; border-radius: 8px; background-color: #fafbfb;">
            <div style="text-align: center; margin-bottom: 25px; border-bottom: 1px solid #ddfdf7; padding-bottom: 15px;">
                <h1 style="color: #049f82; margin: 0; font-size: 1.8rem;">SwiphtGreen</h1>
                <p style="color: #474848; font-size: 0.95rem; margin-top: 5px; font-weight: bold; letter-spacing: 1px; text-transform: uppercase;">
                    Hourly Administrative Digest
                </p>
                <p style="color: #718096; font-size: 0.85rem; margin: 5px 0 0 0;">
                    Generated on ${new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}
                </p>
            </div>

            ${attentionHtml}
            ${infoHtml}

            <hr style="border: 0; border-top: 1px solid #ddfdf7; margin: 30px 0;" />
            <p style="color: #718096; font-size: 0.75rem; text-align: center; margin: 0; line-height: 1.4;">
                This is an automated system-generated digest. Please do not reply directly to this email.<br/>
                © 2026 SwiphtGreen. All rights reserved.
            </p>
        </div>
    `;

    return sendEmail({
        to: recipientEmail,
        subject: `SwiphtGreen Hourly Admin Digest — ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} (${events.length} Events)`,
        htmlContent
    });
}

function formatLagosDateTime(isoString) {
    if (!isoString) return 'No date set';
    try {
        const date = new Date(isoString);
        // Format: Fri, 12 Dec 2026, 9:00 AM
        const formatted = date.toLocaleString('en-GB', {
            timeZone: 'Africa/Lagos',
            weekday: 'short',
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
            hour12: true
        });
        return `${formatted} WAT`;
    } catch (e) {
        return isoString;
    }
}

function formatLagosDateOnly(dateStrOrIso) {
    if (!dateStrOrIso) return 'N/A';
    try {
        const trimmed = String(dateStrOrIso).trim();
        if (/^\d{2}-\d{2}-\d{4}$/.test(trimmed)) return trimmed;
        if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
            const [y, m, d] = trimmed.split('-');
            return `${d}-${m}-${y}`;
        }
        const d = new Date(trimmed);
        if (isNaN(d.getTime())) return trimmed;
        const day = String(d.getDate()).padStart(2, '0');
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const year = d.getFullYear();
        return `${day}-${month}-${year}`;
    } catch (e) {
        return String(dateStrOrIso);
    }
}

async function sendProjectPendingCustomerEmail(email, customerName, configName) {
    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddfdf7; border-radius: 8px; background-color: #fafbfb;">
            <div style="text-align: center; margin-bottom: 20px;">
                <h1 style="color: #049f82; margin: 0;">SwiphtGreen</h1>
                <p style="color: #474848; font-size: 0.9rem; margin-top: 5px;">Your independent power partner</p>
            </div>
            <h2 style="color: #131313; text-align: center; margin-bottom: 24px;">Project Status Update: Pending</h2>
            <p style="color: #474848; font-size: 1rem; line-height: 1.6;">
                Dear ${escapeHtml(customerName || 'Customer')},
            </p>
            <p style="color: #474848; font-size: 1rem; line-height: 1.6;">
                Your project (<strong>${escapeHtml(configName || 'Solar Installation')}</strong>) has not started on the planned date. Our team is arranging a new date and will contact you shortly.
            </p>
            <p style="color: #474848; font-size: 0.95rem; line-height: 1.6; margin-top: 20px;">
                We apologize for the delay and appreciate your patience as we ensure all logistics and hardware are ready for your installation.
            </p>
            <hr style="border: 0; border-top: 1px solid #ddfdf7; margin: 30px 0;" />
            <p style="color: #718096; font-size: 0.75rem; text-align: center; margin: 0;">
                © 2026 SwiphtGreen. All rights reserved.
            </p>
        </div>
    `;

    return sendEmail({
        to: email,
        subject: `SwiphtGreen Project Update: Pending (${configName || 'Solar Installation'})`,
        htmlContent
    });
}

async function sendProjectsFlippedAdminEmail(adminEmail, flippedProjects) {
    if (!flippedProjects || flippedProjects.length === 0) return;

    let listHtml = '';
    flippedProjects.forEach(p => {
        const formattedDate = formatLagosDateTime(p.plannedStartAt);
        listHtml += `
            <li style="margin-bottom: 12px; border-bottom: 1px solid #edf2f7; padding-bottom: 8px;">
                <strong>${escapeHtml(p.customerName || 'Customer')}</strong> — <em>${escapeHtml(p.configName || 'Solar Project')}</em><br/>
                <span style="color: #e53e3e; font-size: 0.9rem;">Planned Start: ${formattedDate}</span><br/>
                <span style="color: #718096; font-size: 0.85rem;">Project ID: ${p.id}</span>
            </li>
        `;
    });

    const adminProjectsUrl = process.env.BASE_URL ? `${process.env.BASE_URL}/configure.html#admin-projects` : 'https://swiphtgreen.com/configure.html#admin-projects';

    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddfdf7; border-radius: 8px; background-color: #fafbfb;">
            <div style="text-align: center; margin-bottom: 20px;">
                <h1 style="color: #049f82; margin: 0;">SwiphtGreen Admin</h1>
                <p style="color: #474848; font-size: 0.9rem; margin-top: 5px;">Project Tracking Alert</p>
            </div>
            <h2 style="color: #c53030; text-align: center; margin-bottom: 15px;">Projects Automatically Flipped to Pending</h2>
            <p style="color: #474848; font-size: 1rem; line-height: 1.6;">
                The following ${flippedProjects.length} project(s) were scheduled to commence but were not started by their planned date/time. They have been automatically flipped to <strong>PENDING</strong>:
            </p>
            <ul style="padding-left: 20px; color: #2d3748; line-height: 1.5; font-size: 0.95rem;">
                ${listHtml}
            </ul>
            <div style="text-align: center; margin: 25px 0;">
                <a href="${adminProjectsUrl}" style="background-color: #049f82; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; font-weight: bold; display: inline-block;">
                    View Admin Projects Tab
                </a>
            </div>
            <hr style="border: 0; border-top: 1px solid #ddfdf7; margin: 30px 0;" />
            <p style="color: #718096; font-size: 0.75rem; text-align: center; margin: 0;">
                © 2026 SwiphtGreen Operations
            </p>
        </div>
    `;

    return sendEmail({
        to: adminEmail,
        subject: `[ATTENTION] ${flippedProjects.length} Project(s) Auto-Flipped to Pending`,
        htmlContent
    });
}

async function sendInstallationRSVPReminderEmail(email, details = {}) {
    const { customerName, configName, startIsoString } = details;
    const formattedDateTimeWAT = formatLagosDateTime(startIsoString);

    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddfdf7; border-radius: 8px; background-color: #fafbfb; color: #131313;">
            <div style="text-align: center; border-bottom: 2px solid #049f82; padding-bottom: 15px; margin-bottom: 25px;">
                <h1 style="color: #049f82; margin: 0;">SwiphtGreen</h1>
                <p style="color: #474848; font-size: 0.9rem; margin: 5px 0 0 0;">Solar Installation Kickoff — Calendar Confirmation Required</p>
            </div>

            <p style="font-size: 1rem; line-height: 1.6; color: #474848;">
                Dear ${escapeHtml(customerName || 'Valued Customer')},
            </p>
            <p style="font-size: 1rem; line-height: 1.6; color: #474848;">
                This is a friendly reminder to confirm and block your calendar for your upcoming SwiphtGreen solar installation (<strong>${escapeHtml(configName || 'Solar Installation')}</strong>).
            </p>

            <div style="background-color: #ddfdf7; padding: 15px; border-radius: 8px; border-left: 4px solid #0afacd; margin: 25px 0;">
                <p style="margin: 0 0 8px 0; font-size: 1rem; color: #131313;"><strong>Installation Kickoff:</strong></p>
                <p style="margin: 0 0 6px 0; font-size: 0.95rem; color: #474848;">📅 <strong>Date & Time:</strong> ${formattedDateTimeWAT}</p>
                <p style="margin: 0; font-size: 0.95rem; color: #474848;">📍 <strong>Location:</strong> Your Installation Site</p>
            </div>

            <div style="background-color: #fffbeb; border: 1.5px solid #f59e0b; padding: 15px; border-radius: 8px; margin: 25px 0;">
                <p style="margin: 0 0 8px 0; font-size: 0.95rem; font-weight: 700; color: #92400e;">Action Required: Accept Calendar Invitation</p>
                <p style="margin: 0; font-size: 0.9rem; color: #78350f; line-height: 1.5;">
                    Please open the Google Calendar invitation sent to this email address and click <strong>'Yes'</strong> to accept the event. This confirms your site will be accessible and allows our engineering crew to lock in hardware dispatch.
                </p>
            </div>

            <p style="font-size: 0.95rem; line-height: 1.6; color: #474848;">
                If you need to reschedule or have any site preparation questions, please reach out to our team at <a href="mailto:swiphtgreen@gmail.com" style="color: #049f82;">swiphtgreen@gmail.com</a>.
            </p>

            <hr style="border: 0; border-top: 1px solid #ddfdf7; margin: 30px 0;" />
            <p style="color: #718096; font-size: 0.75rem; text-align: center; margin: 0;">
                © 2026 SwiphtGreen Operations. All rights reserved.
            </p>
        </div>
    `;

    return sendEmail({
        to: email,
        subject: `[Action Required] Confirm Solar Installation Date (${formattedDateTimeWAT})`,
        htmlContent
    });
}

module.exports = {
    sendOtpEmail,
    sendQuoteEmail,
    sendBookingConfirmationEmail,
    sendRSVPReminderEmail,
    sendReceiptEmail,
    generateInvoicePdf,
    calculateInvoiceSummary,
    generateReceiptPdf,
    sendInvestorPledgeEmail,
    sendInvestorApprovalEmail,
    sendInvestorPayoutEmail,
    sendGiftPowerConfirmationEmail,
    sendGiftPowerInternalNotificationEmail,
    sendAdminDigestEmail,
    sendProjectPendingCustomerEmail,
    sendProjectsFlippedAdminEmail,
    sendInstallationRSVPReminderEmail,
    formatLagosDateTime,
    formatLagosDateOnly
};
