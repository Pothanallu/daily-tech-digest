# Daily Tech Digest

An automated daily technology news digest built with Google Apps Script and the Gemini API. It collects articles from major tech RSS feeds, summarizes and ranks them with AI, and emails a clean HTML digest every morning.

## Features

- Fetches articles from 11 RSS/Atom feeds (TechCrunch, The Verge, Ars Technica, Wired, MIT Technology Review, Hacker News, OpenAI, Google AI and more)
- AI-generated summary, category, "why it matters" note, and 1-5 importance score for each story
- Ranks stories by importance and recency, then emails the top 20
- Duplicate protection: tracks sent articles for 60 days so you never get the same story twice
- Fallback keyword classifier if the AI call fails
- Responsive HTML email with HTML escaping for safe rendering
- Runs automatically every day via a time-based trigger (6 AM IST)

## Tech Stack

Google Apps Script, JavaScript, Gemini API, Gmail (MailApp), XmlService, PropertiesService

## How It Works

1. Reads RSS/Atom feeds and removes duplicate or already-sent links
2. Sorts by publish date and sends the latest candidates to Gemini
3. Gemini returns category, summary, relevance, and why it matters as JSON
4. Top stories are formatted into an HTML email and sent to your inbox

## Setup

1. Create a new project at [script.google.com](https://script.google.com)
2. Copy `Code.gs` and `appsscript.json` from this repo
3. Get a Gemini API key from [Google AI Studio](https://aistudio.google.com)
4. Go to Project Settings → Script Properties → add `GEMINI_API_KEY` with your key
5. Run `sendTechDigest()` once to test and grant permissions
6. Run `setupDailyTrigger()` once to schedule the daily email

## Configuration

Edit the `CONFIG` object at the top of `Code.gs` to change feeds, number of articles, model, time zone, and send hour.

## Author

Mahesh Pothan Allu
