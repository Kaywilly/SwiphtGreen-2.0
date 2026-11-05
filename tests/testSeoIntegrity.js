const fs = require('fs');
const path = require('path');
const assert = require('assert');

const publicDir = path.join(__dirname, '..', 'public');
const htmlFiles = fs.readdirSync(publicDir).filter(f => f.endsWith('.html'));

console.log(`Auditing SEO Integrity across ${htmlFiles.length} HTML files...`);

assert.strictEqual(htmlFiles.length, 13, `Expected 13 HTML files in public directory, found ${htmlFiles.length}`);

let totalErrors = 0;

for (const file of htmlFiles) {
    const filePath = path.join(publicDir, file);
    const content = fs.readFileSync(filePath, 'utf8');

    console.log(`\nChecking: ${file}`);

    // 1. Title
    const titleMatch = content.match(/<title>([^<]+)<\/title>/i);
    if (!titleMatch) {
        console.error(`  FAIL: Missing <title> tag`);
        totalErrors++;
    } else {
        const titleText = titleMatch[1];
        if (!titleText.toLowerCase().includes('swiphtgreen')) {
            console.error(`  FAIL: <title> does not include brand 'SwiphtGreen': "${titleText}"`);
            totalErrors++;
        } else {
            console.log(`  PASS: <title> -> "${titleText}"`);
        }
    }

    // 2. Meta description
    const descMatch = content.match(/<meta\s+name=["']description["']\s+content=(["'])([\s\S]*?)\1/i) 
                   || content.match(/<meta\s+content=(["'])([\s\S]*?)\1\s+name=["']description["']/i);
    if (!descMatch) {
        console.error(`  FAIL: Missing <meta name="description">`);
        totalErrors++;
    } else {
        const descText = descMatch[2].trim();
        if (descText.length < 50) {
            console.error(`  FAIL: Description is too short (${descText.length} chars)`);
            totalErrors++;
        } else {
            console.log(`  PASS: Description (${descText.length} chars)`);
        }
    }

    // 3. Meta keywords
    const kwMatch = content.match(/<meta\s+name=["']keywords["']\s+content=["']([^"']+)["']/i);
    if (!kwMatch) {
        console.error(`  FAIL: Missing <meta name="keywords">`);
        totalErrors++;
    } else {
        console.log(`  PASS: Keywords present`);
    }

    // 4. Canonical
    const canonMatch = content.match(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)["']/i);
    if (!canonMatch) {
        console.error(`  FAIL: Missing canonical tag`);
        totalErrors++;
    } else {
        const canonHref = canonMatch[1];
        const expectedFile = file === 'index.html' ? '' : file;
        const expectedUrl = `https://swiphtgreen.com/${expectedFile}`;
        if (canonHref !== expectedUrl) {
            console.error(`  FAIL: Canonical mismatch. Expected ${expectedUrl}, got ${canonHref}`);
            totalErrors++;
        } else {
            console.log(`  PASS: Canonical -> ${canonHref}`);
        }
    }

    // 5. OpenGraph
    const ogTitle = content.match(/<meta\s+property=["']og:title["']/i);
    const ogDesc = content.match(/<meta\s+property=["']og:description["']/i);
    const ogImage = content.match(/<meta\s+property=["']og:image["']/i);
    const ogUrl = content.match(/<meta\s+property=["']og:url["']/i);
    const ogSiteName = content.match(/<meta\s+property=["']og:site_name["']/i);

    if (!ogTitle || !ogDesc || !ogImage || !ogUrl || !ogSiteName) {
        console.error(`  FAIL: Incomplete OpenGraph tags (title:${!!ogTitle}, desc:${!!ogDesc}, img:${!!ogImage}, url:${!!ogUrl}, siteName:${!!ogSiteName})`);
        totalErrors++;
    } else {
        console.log(`  PASS: Complete OpenGraph tags`);
    }

    // 6. Twitter Card
    const twCard = content.match(/<meta\s+name=["']twitter:card["']/i);
    const twTitle = content.match(/<meta\s+name=["']twitter:title["']/i);
    const twDesc = content.match(/<meta\s+name=["']twitter:description["']/i);
    const twImage = content.match(/<meta\s+name=["']twitter:image["']/i);

    if (!twCard || !twTitle || !twDesc || !twImage) {
        console.error(`  FAIL: Incomplete Twitter card tags (card:${!!twCard}, title:${!!twTitle}, desc:${!!twDesc}, img:${!!twImage})`);
        totalErrors++;
    } else {
        console.log(`  PASS: Complete Twitter card tags`);
    }

    // 7. PWA Manifest & Touch Icon
    const manifest = content.match(/<link\s+rel=["']manifest["']\s+href=["']site\.webmanifest["']/i);
    const touchIcon = content.match(/<link\s+rel=["']apple-touch-icon["']/i);
    if (!manifest || !touchIcon) {
        console.error(`  FAIL: Missing PWA manifest or apple-touch-icon`);
        totalErrors++;
    } else {
        console.log(`  PASS: PWA manifest & apple-touch-icon present`);
    }

    // 8. Schema.org JSON-LD parsing
    const schemaRegex = /<script\s+type=["']application\/ld\+json["']>([\s\S]*?)<\/script>/gi;
    let schemaMatch;
    let schemaCount = 0;
    while ((schemaMatch = schemaRegex.exec(content)) !== null) {
        schemaCount++;
        const rawJson = schemaMatch[1].trim();
        try {
            const parsed = JSON.parse(rawJson);
            assert.ok(parsed['@context'], 'Schema missing @context');
            console.log(`  PASS: Valid JSON-LD Schema (@type: ${parsed['@type'] || (parsed['@graph'] ? '@graph[' + parsed['@graph'].length + ']' : 'unknown')})`);
        } catch (jsonErr) {
            console.error(`  FAIL: Invalid JSON in application/ld+json:`, jsonErr.message);
            totalErrors++;
        }
    }
    if (schemaCount === 0) {
        console.error(`  FAIL: No Schema.org JSON-LD found in ${file}`);
        totalErrors++;
    }
}

// 9. Sitemap.xml checks
console.log('\nChecking: sitemap.xml');
const sitemapPath = path.join(publicDir, 'sitemap.xml');
assert.ok(fs.existsSync(sitemapPath), 'sitemap.xml does not exist');
const sitemapContent = fs.readFileSync(sitemapPath, 'utf8');

assert.ok(sitemapContent.includes('<urlset'), 'sitemap.xml missing <urlset>');
assert.ok(sitemapContent.includes('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'), 'sitemap.xml missing standard XML namespace');

for (const file of htmlFiles) {
    const expectedLoc = file === 'index.html' ? 'https://swiphtgreen.com/' : `https://swiphtgreen.com/${file}`;
    if (!sitemapContent.includes(`<loc>${expectedLoc}</loc>`)) {
        console.error(`  FAIL: sitemap.xml is missing URL for ${file} (${expectedLoc})`);
        totalErrors++;
    } else {
        console.log(`  PASS: Sitemap contains ${expectedLoc}`);
    }
}

// 10. robots.txt checks
console.log('\nChecking: robots.txt');
const robotsPath = path.join(publicDir, 'robots.txt');
assert.ok(fs.existsSync(robotsPath), 'robots.txt does not exist');
const robotsContent = fs.readFileSync(robotsPath, 'utf8');
assert.ok(robotsContent.includes('User-agent: *'), 'robots.txt missing User-agent: *');
assert.ok(robotsContent.includes('Sitemap: https://swiphtgreen.com/sitemap.xml'), 'robots.txt missing Sitemap directive');
console.log('  PASS: robots.txt valid');

// 11. site.webmanifest checks
console.log('\nChecking: site.webmanifest');
const manifestPath = path.join(publicDir, 'site.webmanifest');
assert.ok(fs.existsSync(manifestPath), 'site.webmanifest does not exist');
const manifestContent = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
assert.ok(manifestContent.name && manifestContent.name.includes('SwiphtGreen'), 'manifest missing SwiphtGreen name');
console.log('  PASS: site.webmanifest valid');

if (totalErrors > 0) {
    console.error(`\nSEO INTEGRITY AUDIT FAILED with ${totalErrors} errors!`);
    process.exit(1);
} else {
    console.log(`\nALL SEO INTEGRITY CHECKS PASSED (0 errors)!`);
}
