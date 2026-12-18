# Sketch packet: Applicable, tracker first screen

You are drawing ONE static HTML sketch of one design direction for a web app called **Applicable**. The owner will choose between five directions from these sketches, so this sketch is that direction's only advocate. Two earlier designs were rejected by the owner as "very standard" and "bland, tasteless, and simple". The owner asked for: "very unique and catchy and futuristic", "nobody has ever seen before". Commit fully to your direction. A timid, tidy rendition fails.

## What Applicable is
A job-application tool. It rewrites your CV and cover letter for a job posting, checks every claim against your real profile, then tracks each application until an outcome. This sketch is the **home screen: the application tracker**. It answers: how many did I apply to, what is pending, where does each one stand, what is due today.

## Hard rules for the file
- ONE self-contained HTML file. Inline `<style>` only. **No JavaScript.** Nothing fetched except Google Fonts `<link>` tags.
- The canvas is exactly **1440 x 900**: `html,body{margin:0;width:1440px;height:900px;overflow:hidden}`. Nothing may scroll or overflow.
- Under 200 lines. Inline SVG is allowed and encouraged for diagrams.
- It is a working product screen first: a visible navigation (Applications [current], New application as the primary button, My profile, Designs, Settings), the headline counts, the direction's signature visual, a readable list of applications with their status, and a small "Due today" area. A person must be able to tell where every application stands.
- Real content only (the sample data below). No lorem ipsum, no placeholder boxes. Put the small words "Sample data" somewhere quiet.
- Text contrast: body text at least 4.5:1 against its background.
- Do not use: gradient text, glassmorphism/blur panels, a stripe down one side of a rounded box, emoji, an eyebrow/kicker label above a heading, section numbers like 01/02/03, rows of identical icon+heading+text cards.
- The page will be previewed as a thumbnail where text under 22px is drawn as grey bars. So composition, colour at page scale, and LARGE display type must carry the identity. Make the big things big (display type 72 to 160px).
- Fonts: use only the Google Fonts named in your card spec.

## Sample data (use it exactly; do not invent other companies or numbers)
Totals since 3 Nov: **24** applications sent · **9** waiting for a reply · **3** in interviews · **1** offer · **6** gone quiet (no reply for 14+ days) · **5** closed. Reply rate 38%. Median time to a reply: 6 days.

Applications (company, role, state, match score):
1. Harbor & Vale, Senior Data Analyst, Offer received 12 Dec, 91
2. Northwind Logistics, Data Analyst, Interview Thu 17 Dec 10:00, 88
3. Fernhill Energy, Data Scientist, Interview done, waiting, 77
4. Kestrel Health, Product Analyst, Screening call booked, 84
5. Lumen Retail, Insights Analyst, Applied today, 90
6. Cloudly Freight, BI Analyst, Applied 3 days ago, 86
7. Tidewater Bank, Risk Analyst, Applied 8 days ago, 82
8. Brightline Rail, Analytics Engineer, No reply for 16 days, 79
9. Printworks, Reporting Analyst, Rejected 9 Dec, 71

Stages in order: Applied → Screening → Interview → Offer. Side states: Gone quiet (14+ days without a reply), Closed (rejected or withdrawn).

Due today: "Follow up with Brightline Rail: 16 days quiet" and "Prepare for Northwind Logistics: interview Thu 10:00".
Engine status line for the nav: "Claude plan · ready".
