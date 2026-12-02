const CONFIG = {
  // Broad technology news sources.
  feeds: [
    "https://techcrunch.com/feed/",
    "https://www.theverge.com/rss/index.xml",
    "https://feeds.arstechnica.com/arstechnica/index",
    "https://www.wired.com/feed/rss",
    "https://www.technologyreview.com/feed/",
    "https://www.engadget.com/rss.xml",
    "https://news.ycombinator.com/rss",
    "https://openai.com/news/rss.xml",
    "https://blog.google/technology/ai/rss/",
    "https://arstechnica.com/security/feed/",
    "https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=en-US&gl=US&ceid=US:en",
  ],

  // Check up to 4 recent entries per source.
  articlesPerFeed: 4,

  // Limit Gemini usage and email size.
  maxArticlesToAnalyze: 30,
  maxEmailArticles: 20,

  model: "gemini-3.5-flash-lite",

  timeZone: "Asia/Kolkata",
  dailyHour: 6,

  dedupDays: 60,
  maxSummaryCharacters: 1200,
};

const SENT_PREFIX = "SENT_ARTICLE_";

/**
 * Main function.
 */
function sendTechDigest() {
  const props = PropertiesService.getScriptProperties();
  const email = Session.getEffectiveUser().getEmail();

  if (!props.getProperty("GEMINI_API_KEY")) {
    throw new Error("Missing GEMINI_API_KEY in Script Properties.");
  }

  if (!email) {
    throw new Error("Could not identify the email recipient.");
  }

  removeExpiredArticles();

  const processed = props.getProperties();
  const seen = {};
  const articles = [];

  // 1. Fetch articles from all configured feeds.
  CONFIG.feeds.forEach(function (feedUrl) {
    try {
      const response = UrlFetchApp.fetch(feedUrl, {
        muteHttpExceptions: true,
        followRedirects: true,
      });

      if (response.getResponseCode() !== 200) {
        console.warn(
          "Feed failed: HTTP " + response.getResponseCode() + " - " + feedUrl,
        );
        return;
      }

      const root = XmlService.parse(response.getContentText()).getRootElement();

      const rootName = root.getName();
      let entries = [];
      let source = "Technology News";

      if (rootName === "rss") {
        const channel = findChild(root, "channel");

        if (!channel) {
          console.warn("RSS channel missing: " + feedUrl);
          return;
        }

        source = getChildText(channel, "title") || source;
        entries = findChildren(channel, "item");
      } else if (rootName === "feed") {
        // Atom feeds use <feed> and <entry>.
        source = getChildText(root, "title") || source;
        entries = findChildren(root, "entry");
      } else {
        console.warn("Unsupported feed format: " + feedUrl);
        return;
      }

      entries.slice(0, CONFIG.articlesPerFeed).forEach(function (entry) {
        const title = getChildText(entry, "title") || "Untitled article";

        let link = getChildText(entry, "link") || "";

        // Atom links usually store the URL in href.
        if (!link) {
          const linkElement = findChild(entry, "link");
          if (linkElement) {
            link = linkElement.getAttribute("href")
              ? linkElement.getAttribute("href").getValue()
              : "";
          }
        }

        if (!link) return;

        const normalizedLink = normalizeArticleUrl(link);
        const id = hashUrl(normalizedLink);
        const propertyKey = SENT_PREFIX + id;

        if (seen[id] || processed[propertyKey]) return;

        seen[id] = true;

        const content =
          getChildText(entry, "description") ||
          getChildText(entry, "summary") ||
          getChildText(entry, "content") ||
          "";

        const published =
          getChildText(entry, "pubDate") ||
          getChildText(entry, "published") ||
          getChildText(entry, "updated") ||
          getChildText(entry, "date") ||
          "";

        articles.push({
          id: id,
          propertyKey: propertyKey,
          title: cleanText(title),
          link: link,
          source: cleanText(source),
          published: published,
          description: cleanText(content).slice(0, 6000),
        });
      });
    } catch (error) {
      console.warn("Could not read feed " + feedUrl + ": " + error.message);
    }
  });

  if (articles.length === 0) {
    console.log("No new articles found.");
    return;
  }

  // 2. Sort by publication date before selecting AI candidates.
  articles.sort(function (a, b) {
    return getTimestamp(b.published) - getTimestamp(a.published);
  });

  const candidates = articles.slice(0, CONFIG.maxArticlesToAnalyze);

  // 3. Summarize and classify articles.
  candidates.forEach(function (article) {
    try {
      const result = generateAIAnalysis(
        article.title,
        article.description,
        article.source,
      );

      article.category = result.category;
      article.summary = result.summary;
      article.whyItMatters = result.whyItMatters;
      article.relevanceScore = result.relevanceScore;
    } catch (error) {
      console.warn("Gemini failed for " + article.title + ": " + error.message);

      article.category = classifyLocally(
        article.title + " " + article.description,
      );

      article.summary =
        article.description ||
        "Summary unavailable. Read the original article.";

      article.whyItMatters =
        "AI analysis was unavailable. Check the original article.";

      // Retain the story rather than dropping it.
      article.relevanceScore = 1;
    }

    article.summary = cleanText(article.summary).slice(
      0,
      CONFIG.maxSummaryCharacters,
    );

    article.whyItMatters = cleanText(article.whyItMatters).slice(0, 500);
  });

  // 4. Rank by importance, then by publication date.
  candidates.sort(function (a, b) {
    if (b.relevanceScore !== a.relevanceScore) {
      return b.relevanceScore - a.relevanceScore;
    }

    return getTimestamp(b.published) - getTimestamp(a.published);
  });

  // No strict relevance cutoff: general technology stories
  // are allowed into the digest.
  const selected = candidates.slice(0, CONFIG.maxEmailArticles);

  if (selected.length === 0) {
    console.log("No articles available to email.");
    return;
  }

  // 5. Build the HTML email.
  let html = `
    <div style="font-family:Arial,sans-serif;
      max-width:760px;margin:auto;color:#222">

      <h1 style="color:#1565c0">All IT &amp; Tech News Digest</h1>

      <p>Your daily overview of the technology industry.</p>

      <p style="color:#555">
        Coverage: AI, software, cloud, cybersecurity,
        IT companies, startups, gadgets, semiconductors,
        robotics, science and emerging technology.
      </p>

      <p style="font-size:13px;color:#777">
        ${selected.length} articles included |
        ${candidates.length} articles analysed
      </p>

      <hr>
  `;

  selected.forEach(function (article, index) {
    html += `
      <div style="margin:24px 0;padding-bottom:18px;
        border-bottom:1px solid #ddd">

        <p style="font-size:12px;color:#666">
          ${escapeHtml(article.source)} |
          ${escapeHtml(article.category || "Technology")} |
          Importance: ${article.relevanceScore}/5
        </p>

        <h2 style="font-size:19px;line-height:1.4">
          <a href="${escapeHtml(article.link)}"
             style="color:#1565c0;text-decoration:none">
            ${index + 1}. ${escapeHtml(article.title)}
          </a>
        </h2>

        ${
          article.published
            ? `<p style="font-size:12px;color:#777">
               ${escapeHtml(article.published)}
             </p>`
            : ""
        }

        <h3 style="font-size:15px">Summary</h3>

        <p style="font-size:14px;line-height:1.7">
          ${escapeHtml(article.summary)}
        </p>

        <h3 style="font-size:15px;color:#1565c0">
          Why it matters
        </h3>

        <p style="font-size:14px;line-height:1.7">
          ${escapeHtml(article.whyItMatters)}
        </p>

        <a href="${escapeHtml(article.link)}">
          Read original article
        </a>
      </div>
    `;
  });

  html += `
      <hr>
      <p style="font-size:12px;color:#777">
        This digest covers selected items from configured RSS feeds,
        not every technology story published worldwide.
        AI summaries can contain errors; verify important facts
        using the original sources.
      </p>
    </div>
  `;

  // 6. Send email first.
  MailApp.sendEmail({
    to: email,
    subject:
      "All IT & Tech News Digest - " +
      Utilities.formatDate(new Date(), CONFIG.timeZone, "dd MMM yyyy"),
    body:
      "Your All IT & Tech News Digest is ready. " +
      "Please open this email in an HTML-capable email client.",
    htmlBody: html,
  });

  // Record only articles actually included in the email.
  // Unselected articles can be considered in a later run.
  const sentAt = new Date().toISOString();

  selected.forEach(function (article) {
    props.setProperty(article.propertyKey, sentAt);
  });

  console.log(
    "Digest sent. Included " +
      selected.length +
      " articles; analysed " +
      candidates.length +
      ".",
  );
}

/**
 * Ask Gemini to summarize and categorize a news story.
 */
function generateAIAnalysis(title, description, source) {
  const apiKey =
    PropertiesService.getScriptProperties().getProperty("GEMINI_API_KEY");

  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(CONFIG.model) +
    ":generateContent";

  const prompt = `
You are an impartial technology news editor.

Summarize this news story for an IT professional.

Cover technology broadly, including:
- AI, machine learning and research
- Programming languages, software and developer tools
- Cloud, databases, DevOps and infrastructure
- Cybersecurity, privacy and data breaches
- IT services companies, startups, funding and acquisitions
- Smartphones, computers, chips and consumer electronics
- Robotics, space, science and emerging technologies
- Technology policy, regulation and major industry developments

Return ONLY a valid JSON object:
{
  "category": "short category name",
  "summary": "3 to 5 informative sentences",
  "whyItMatters": "1 or 2 practical sentences",
  "relevanceScore": 3
}

Scoring:
5 = Major development or highly significant story.
4 = Important technology or industry news.
3 = Useful general technology news.
2 = Minor, niche or less consequential news.
1 = Low-impact or weakly relevant news.

Do not reject a story merely because it is not about programming.
Score the actual importance of the story, not just its topic.
Do not invent facts or claim details not present in the text.
If information is limited, be transparent.
Use simple, professional English.
The score must be an integer from 1 to 5.

Source: ${source}
Headline: ${title}

Available article text:
${description}
`;

  const response = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    headers: {
      "x-goog-api-key": apiKey,
    },
    payload: JSON.stringify({
      contents: [
        {
          parts: [{ text: prompt }],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 350,
        responseMimeType: "application/json",
      },
    }),
    muteHttpExceptions: true,
  });

  const status = response.getResponseCode();
  const responseText = response.getContentText();

  if (status !== 200) {
    throw new Error("Gemini HTTP " + status + ": " + responseText);
  }

  const data = JSON.parse(responseText);
  const candidate = data.candidates && data.candidates[0];

  if (!candidate || !candidate.content || !candidate.content.parts) {
    throw new Error("Gemini returned no usable content.");
  }

  const output = candidate.content.parts
    .map(function (part) {
      return part.text || "";
    })
    .join("")
    .trim();

  const result = JSON.parse(output);

  if (!result.summary || !result.whyItMatters) {
    throw new Error("Gemini response is incomplete.");
  }

  const score = Number(result.relevanceScore);

  return {
    category: String(result.category || "Technology"),
    summary: String(result.summary),
    whyItMatters: String(result.whyItMatters),
    relevanceScore: Math.max(
      1,
      Math.min(5, Number.isFinite(score) ? Math.round(score) : 3),
    ),
  };
}

/**
 * Install one daily trigger targeting 6–7 AM IST.
 * Run manually once after saving this script.
 */
function setupDailyTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === "sendTechDigest") {
      ScriptApp.deleteTrigger(trigger);
    }
  });

  ScriptApp.newTrigger("sendTechDigest")
    .timeBased()
    .everyDays(1)
    .atHour(CONFIG.dailyHour)
    .inTimezone(CONFIG.timeZone)
    .create();

  console.log(
    "Daily trigger created for " +
      CONFIG.dailyHour +
      ":00–" +
      (CONFIG.dailyHour + 1) +
      ":00 IST.",
  );
}

/**
 * Delete processed-link records older than 60 days.
 */
function removeExpiredArticles() {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();

  const cutoff = Date.now() - CONFIG.dedupDays * 24 * 60 * 60 * 1000;

  Object.keys(all).forEach(function (key) {
    if (key.indexOf(SENT_PREFIX) !== 0) return;

    const timestamp = Date.parse(all[key]);

    if (!Number.isFinite(timestamp) || timestamp < cutoff) {
      props.deleteProperty(key);
    }
  });
}

/**
 * Find a child XML element regardless of its namespace.
 */
function findChild(parent, name) {
  if (!parent) return null;

  const children = parent.getChildren();

  for (let i = 0; i < children.length; i++) {
    if (children[i].getName() === name) {
      return children[i];
    }
  }

  return null;
}

/**
 * Find all matching child elements regardless of namespace.
 */
function findChildren(parent, name) {
  if (!parent) return [];

  return parent.getChildren().filter(function (child) {
    return child.getName() === name;
  });
}

/**
 * Safely read an XML child's text.
 */
function getChildText(parent, name) {
  const child = findChild(parent, name);
  return child ? child.getText() : "";
}

/**
 * Normalize article links to reduce duplicates.
 */
function normalizeArticleUrl(url) {
  return String(url || "")
    .trim()
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "");
}

/**
 * Generate a SHA-256 article ID.
 */
function hashUrl(url) {
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    url,
    Utilities.Charset.UTF_8,
  );

  return bytes
    .map(function (byte) {
      return ("0" + ((byte + 256) % 256).toString(16)).slice(-2);
    })
    .join("");
}

/**
 * Local category fallback if AI analysis fails.
 */
function classifyLocally(text) {
  const value = String(text || "").toLowerCase();

  if (
    /cybersecurity|cyberattack|ransomware|malware|vulnerability|data breach/.test(
      value,
    )
  ) {
    return "Cybersecurity";
  }

  if (/devops|docker|kubernetes|ci\/cd|jenkins/.test(value)) {
    return "DevOps";
  }

  if (
    /artificial intelligence|\bai\b|machine learning|llm|generative ai/.test(
      value,
    )
  ) {
    return "Artificial Intelligence";
  }

  if (/cloud|aws|azure|google cloud|infrastructure/.test(value)) {
    return "Cloud Computing";
  }

  if (
    /java|python|javascript|programming|software|developer|database|sql/.test(
      value,
    )
  ) {
    return "Software & Development";
  }

  if (/startup|funding|acquisition|layoff|investment/.test(value)) {
    return "IT Industry & Business";
  }

  if (/chip|semiconductor|robotics|quantum|space|science/.test(value)) {
    return "Emerging Technology";
  }

  return "General Technology";
}

/**
 * Parse publication dates safely.
 */
function getTimestamp(value) {
  const timestamp = Date.parse(value || "");
  return Number.isFinite(timestamp) ? timestamp : 0;
}

/**
 * Convert RSS/Atom markup into readable plain text.
 */
function cleanText(value) {
  return String(value || "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;|&#34;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, function (match, code) {
      const n = Number(code);
      return n >= 1 && n <= 65535 ? String.fromCharCode(n) : " ";
    })
    .replace(/&#x([0-9a-f]+);/gi, function (match, code) {
      const n = parseInt(code, 16);
      return n >= 1 && n <= 65535 ? String.fromCharCode(n) : " ";
    })
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Escape text before adding it to HTML.
 */
function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
