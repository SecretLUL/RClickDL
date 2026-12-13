(() => {
  "use strict";

  const DIRECT_MEDIA_EXT_RE = /\.(mp4|webm|mkv|mov|m4v|m3u8|mpd|mp3|m4a|ogg|opus)(\?|$)/i;
  const KNOWN_LINK_HOSTS = [
    "youtube.com",
    "youtu.be",
    "x.com",
    "twitter.com",
    "instagram.com",
    "tiktok.com",
    "reddit.com",
    "v.redd.it",
    "twitch.tv",
    "clips.twitch.tv",
    "vimeo.com",
    "dailymotion.com",
    "kick.com",
    "streamable.com",
    "soundcloud.com",
    "fb.watch",
    "bsky.app",
  ];

  // Cached right-click coordinates and element stack for piercing transparent player overlays.
  let lastClick = {
    x: 0,
    y: 0,
    target: null,
    elements: [],
    timestamp: 0,
  };

  document.addEventListener(
    "contextmenu",
    (event) => {
      let elements = [];
      try {
        elements = document.elementsFromPoint(event.clientX, event.clientY) || [];
      } catch {
        elements = event.target ? [event.target] : [];
      }
      lastClick = {
        x: event.clientX,
        y: event.clientY,
        target: event.target,
        elements,
        timestamp: Date.now(),
      };
    },
    { capture: true, passive: true }
  );

  function toAbsUrl(href) {
    if (!href) return "";
    try {
      const u = new URL(href, location.href);
      if (u.protocol === "http:" || u.protocol === "https:") {
        return u.href;
      }
    } catch {
      // ignore invalid URLs
    }
    return "";
  }

  function hostMatches(hostname, list) {
    const h = (hostname || "").toLowerCase();
    return list.some((d) => h === d || h.endsWith("." + d));
  }

  function isPrimaryPlatform(hostname) {
    return hostMatches(hostname, [
      "x.com",
      "twitter.com",
      "youtube.com",
      "youtu.be",
      "instagram.com",
      "tiktok.com",
    ]);
  }

  function findVideoInStack(target, stack) {
    if (target && target.tagName === "VIDEO") return target;
    for (const el of stack) {
      if (el && el.tagName === "VIDEO") return el;
    }
    return null;
  }

  function getClickStack(target) {
    const fresh = Date.now() - lastClick.timestamp < 2000;
    if (fresh && lastClick.elements.length > 0) {
      if (!target || lastClick.elements.includes(target) || lastClick.target === target) {
        return lastClick.elements;
      }
    }
    return target ? [target] : [];
  }

  // ---------------------------------------------------------------------------
  // X / Twitter Resolver
  // ---------------------------------------------------------------------------
  function isXGifPlayer(videoEl, videoContainer) {
    const srcCandidates = [
      videoEl?.currentSrc || "",
      videoEl?.src || "",
      videoEl?.querySelector?.("source")?.getAttribute?.("src") || "",
    ];
    for (const s of srcCandidates) {
      if (/\/tweet_video\/|\.gif(\?|$)/i.test(s)) {
        return true;
      }
    }

    if (videoContainer) {
      if (videoContainer.matches?.('[data-testid="gifPlayer"]') || videoContainer.querySelector?.('[data-testid="gifPlayer"]')) {
        return true;
      }
      const ariaNodes = videoContainer.querySelectorAll("[aria-label]");
      for (const n of ariaNodes) {
        const lbl = n.getAttribute("aria-label") || "";
        if (/\bGIF\b/i.test(lbl)) return true;
      }
      const badgeNodes = videoContainer.querySelectorAll("span, div");
      for (const n of badgeNodes) {
        if (n.childElementCount === 0 && n.textContent && n.textContent.trim() === "GIF") {
          return true;
        }
      }
      if (
        videoEl &&
        videoEl.loop &&
        videoEl.muted &&
        !videoContainer.querySelector('[role="slider"], [aria-label*="Seek" i]')
      ) {
        return true;
      }
    }
    return false;
  }

  function resolveX(target, stack, info) {
    const xPlayerSel = '[data-testid="videoPlayer"], [data-testid="videoComponent"], [data-testid="previewInterstitial"], [data-testid="gifPlayer"]';
    const findVideoContainerFrom = (el) => {
      if (!el?.closest) return null;
      const direct = el.closest(xPlayerSel);
      if (direct) return direct;
      const photo = el.closest('[data-testid="tweetPhoto"]');
      if (photo && photo.querySelector("video")) return photo;
      return null;
    };

    const videoEl =
      findVideoInStack(target, stack) ||
      findVideoContainerFrom(target)?.querySelector?.("video") ||
      stack.map((el) => findVideoContainerFrom(el)?.querySelector?.("video")).find(Boolean) ||
      null;

    const videoContainer =
      findVideoContainerFrom(target) ||
      stack.map((el) => findVideoContainerFrom(el)).find(Boolean) ||
      (videoEl && findVideoContainerFrom(videoEl)) ||
      videoEl;

    // Keep feed clean: only match when clicking an actual video/GIF player, OR a video link.
    if (!videoContainer) {
      if (info?.linkUrl && /\/(status|i\/status)\/\d+/i.test(info.linkUrl)) {
        const linkEl = target?.closest?.("a[href]");
        if (linkEl && linkEl.querySelector("video, [data-testid='videoPlayer'], [data-testid='gifPlayer']")) {
          const linkVid = linkEl.querySelector("video");
          return {
            matched: true,
            url: cleanXStatusUrl(info.linkUrl),
            mediaIndex: 1,
            platform: "X",
            isGif: isXGifPlayer(linkVid, linkEl),
          };
        }
      }
      return { matched: false, platform: "X" };
    }

    const article = videoContainer.closest('article[data-testid="tweet"], article, [aria-modal="true"]');
    let tweetUrl = "";
    let scopeRoot = article || document;

    // Check if the clicked video is inside a quoted tweet nested within an outer tweet article.
    if (article) {
      const quotedBox = findQuotedTweetContainer(videoContainer, article);
      if (quotedBox) {
        const quotedLink = extractXStatusUrlFromScope(quotedBox);
        if (quotedLink) {
          tweetUrl = quotedLink;
          scopeRoot = quotedBox;
        }
      }
      if (!tweetUrl) {
        tweetUrl = extractXStatusUrlFromScope(article);
      }
    }

    // Fallback to page URL when viewing /user/status/<id> directly (e.g. lightbox / photo modal).
    if (!tweetUrl && /\/(status|i\/status)\/\d+/i.test(location.pathname)) {
      tweetUrl = cleanXStatusUrl(location.href);
    }

    if (!tweetUrl) {
      return { matched: false, platform: "X" };
    }

    const mediaIndex = computeXVideoIndex(videoContainer, scopeRoot);
    return {
      matched: true,
      url: tweetUrl,
      mediaIndex,
      platform: "X",
      isGif: isXGifPlayer(videoEl, videoContainer),
    };
  }

  function findQuotedTweetContainer(el, article) {
    // Quoted tweets on X are typically inside a [role="link"] or bordered card inside the article that has its own status link or time element.
    let cur = el.parentElement;
    while (cur && cur !== article) {
      const hasOwnStatus = cur.querySelector('a[href*="/status/"] time');
      if (hasOwnStatus && cur !== article) {
        // Verify this isn't the whole article wrapper containing the main tweet's timestamp
        const allTimes = article.querySelectorAll('a[href*="/status/"] time');
        if (allTimes.length > 1) {
          return cur;
        }
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function extractXStatusUrlFromScope(root) {
    // Timestamp link is the canonical permalink of a tweet.
    const timeLinks = root.querySelectorAll('a[href*="/status/"]');
    for (const a of timeLinks) {
      if (a.querySelector("time")) {
        const cleaned = cleanXStatusUrl(toAbsUrl(a.getAttribute("href")));
        if (cleaned) return cleaned;
      }
    }
    for (const a of timeLinks) {
      const cleaned = cleanXStatusUrl(toAbsUrl(a.getAttribute("href")));
      if (cleaned) return cleaned;
    }
    return "";
  }

  function cleanXStatusUrl(urlStr) {
    try {
      const u = new URL(urlStr);
      const m = u.pathname.match(/^\/([^/]+)\/status\/(\d+)/i);
      if (m) {
        return `https://x.com/${m[1]}/status/${m[2]}`;
      }
      const m2 = u.pathname.match(/^\/i\/status\/(\d+)/i);
      if (m2) {
        return `https://x.com/i/status/${m2[1]}`;
      }
    } catch {
      // ignore
    }
    return "";
  }

  function computeXVideoIndex(clickedContainer, scopeRoot) {
    // Count distinct video players inside the target tweet scope to determine 1-based video index.
    const players = Array.from(scopeRoot.querySelectorAll('[data-testid="videoPlayer"]')).filter((p) => {
      // If scanning outer article, ignore players inside a nested quoted tweet.
      if (scopeRoot.tagName === "ARTICLE") {
        const q = findQuotedTweetContainer(p, scopeRoot);
        if (q) return false;
      }
      return true;
    });

    if (players.length <= 1) return 1;
    for (let i = 0; i < players.length; i++) {
      if (players[i] === clickedContainer || players[i].contains(clickedContainer) || clickedContainer.contains(players[i])) {
        return i + 1;
      }
    }
    return 1;
  }

  // ---------------------------------------------------------------------------
  // YouTube Resolver (Watch, Shorts, Home/Search/Subscriptions/Sidebar feeds)
  // ---------------------------------------------------------------------------
  function resolveYouTube(target, stack, info) {
    // 1. Right-click directly on a video card or link in any feed (Home, Subs, Search, Sidebar, Channel, Shorts shelf).
    const linkFromCard = findYouTubeCardUrl(target, stack, info);
    if (linkFromCard) {
      return {
        matched: true,
        url: linkFromCard,
        mediaIndex: 1,
        platform: "YouTube",
      };
    }

    // 2. Active Shorts player (/shorts/<id>)
    if (/^\/shorts\/[A-Za-z0-9_-]+/.test(location.pathname)) {
      const inShortsPlayer =
        Boolean(findVideoInStack(target, stack)) ||
        Boolean(target?.closest?.("ytd-reel-video-renderer, #shorts-player, .html5-video-player, ytd-shorts-player-controls"));
      if (inShortsPlayer) {
        return {
          matched: true,
          url: cleanYouTubeUrl(location.href),
          mediaIndex: 1,
          platform: "YouTube Shorts",
        };
      }
    }

    // 3. Active Watch player (/watch?v=<id>)
    if (location.pathname === "/watch") {
      const inWatchPlayer =
        Boolean(findVideoInStack(target, stack)) ||
        Boolean(target?.closest?.("#movie_player, .html5-video-player, ytd-player, #player-container"));
      if (inWatchPlayer) {
        return {
          matched: true,
          url: cleanYouTubeUrl(location.href),
          mediaIndex: 1,
          platform: "YouTube",
        };
      }
    }

    return { matched: false, platform: "YouTube" };
  }

  function findYouTubeCardUrl(target, stack, info) {
    if (info?.linkUrl) {
      const cleaned = cleanYouTubeUrl(info.linkUrl);
      if (cleaned) return cleaned;
    }

    const candidates = [target, ...stack].filter(Boolean);
    for (const el of candidates) {
      const a = el.closest?.('a[href*="/watch?"], a[href*="/shorts/"], a[href*="youtu.be/"]');
      if (a) {
        const cleaned = cleanYouTubeUrl(toAbsUrl(a.getAttribute("href")));
        if (cleaned) return cleaned;
      }
    }

    const card = target?.closest?.(
      "ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer, ytd-reel-item-renderer, ytm-shorts-lockup-view-model, ytd-playlist-panel-video-renderer, yt-lockup-view-model"
    );
    if (card) {
      const a = card.querySelector('a[href*="/watch?"], a[href*="/shorts/"]');
      if (a) {
        const cleaned = cleanYouTubeUrl(toAbsUrl(a.getAttribute("href")));
        if (cleaned) return cleaned;
      }
    }
    return "";
  }

  function cleanYouTubeUrl(urlStr) {
    try {
      const u = new URL(urlStr);
      const h = u.hostname.toLowerCase();
      if (h === "youtu.be") {
        const id = u.pathname.replace(/^\/+/, "").split("/")[0];
        if (id) return `https://www.youtube.com/watch?v=${id}`;
      }
      if (h.endsWith("youtube.com")) {
        if (u.pathname === "/watch") {
          const v = u.searchParams.get("v");
          if (v) return `https://www.youtube.com/watch?v=${v}`;
        }
        const m = u.pathname.match(/^\/shorts\/([A-Za-z0-9_-]+)/);
        if (m) {
          return `https://www.youtube.com/shorts/${m[1]}`;
        }
        const live = u.pathname.match(/^\/live\/([A-Za-z0-9_-]+)/);
        if (live) {
          return `https://www.youtube.com/watch?v=${live[1]}`;
        }
      }
    } catch {
      // ignore
    }
    return "";
  }

  // ---------------------------------------------------------------------------
  // Instagram Resolver (Feed, Reels, Carousels, Stories, Direct Posts)
  // ---------------------------------------------------------------------------
  function resolveInstagram(target, stack, info) {
    // 1. Direct link to a reel in profile/explore grid
    if (info?.linkUrl && /\/reel\/[A-Za-z0-9_-]+/i.test(info.linkUrl)) {
      return {
        matched: true,
        url: cleanInstagramUrl(info.linkUrl),
        mediaIndex: 1,
        platform: "Instagram",
      };
    }

    const videoEl = findVideoInStack(target, stack) || findNearbyInstagramVideo(target, stack);
    const linkEl = target?.closest?.('a[href*="/reel/"], a[href*="/p/"]');

    // Profile / Explore grid tile that is a reel
    if (!videoEl && linkEl) {
      const href = toAbsUrl(linkEl.getAttribute("href"));
      if (/\/reel\/[A-Za-z0-9_-]+/i.test(href)) {
        return {
          matched: true,
          url: cleanInstagramUrl(href),
          mediaIndex: 1,
          platform: "Instagram",
        };
      }
    }

    if (!videoEl) {
      return { matched: false, platform: "Instagram" };
    }

    // Stories
    if (/^\/stories\/[^/]+/i.test(location.pathname)) {
      return {
        matched: true,
        url: location.href.split("?")[0],
        mediaIndex: 1,
        platform: "Instagram Story",
      };
    }

    // Find enclosing post container (article, modal dialog, or reel slide)
    const postContainer =
      videoEl.closest('article, [role="dialog"], section, main') ||
      target?.closest?.('article, [role="dialog"]');

    let postUrl = "";
    if (postContainer) {
      postUrl = extractInstagramPostUrl(postContainer);
    }
    if (!postUrl && /^\/(reel|reels|p)\/[A-Za-z0-9_-]+/i.test(location.pathname)) {
      postUrl = cleanInstagramUrl(location.href);
    }

    if (!postUrl) {
      return { matched: false, platform: "Instagram" };
    }

    const mediaIndex = computeInstagramCarouselVideoIndex(videoEl, postContainer);
    return {
      matched: true,
      url: postUrl,
      mediaIndex,
      platform: "Instagram",
    };
  }

  function findNearbyInstagramVideo(target, stack) {
    // Instagram often places transparent tap-to-mute / play-button overlays as siblings of <video> inside a shared wrapper.
    const candidates = [target, ...stack].filter(Boolean);
    for (const el of candidates) {
      let cur = el;
      for (let depth = 0; depth < 6 && cur && cur !== document.body; depth++) {
        if (cur.tagName === "VIDEO") return cur;
        // Stop climbing if we hit an entire article/post so we don't match clicks on captions/comments.
        if (cur.tagName === "ARTICLE") break;
        const vid = cur.querySelector(":scope > video, :scope > div > video");
        if (vid) {
          const rect = vid.getBoundingClientRect();
          if (
            rect.width > 0 &&
            rect.height > 0 &&
            lastClick.x >= rect.left - 8 &&
            lastClick.x <= rect.right + 8 &&
            lastClick.y >= rect.top - 8 &&
            lastClick.y <= rect.bottom + 8
          ) {
            return vid;
          }
        }
        cur = cur.parentElement;
      }
    }
    return null;
  }

  function extractInstagramPostUrl(container) {
    // Prefer links containing a <time> element (canonical post permalink).
    const links = container.querySelectorAll('a[href*="/reel/"], a[href*="/p/"]');
    for (const a of links) {
      if (a.querySelector("time")) {
        const cleaned = cleanInstagramUrl(toAbsUrl(a.getAttribute("href")));
        if (cleaned) return cleaned;
      }
    }
    for (const a of links) {
      const cleaned = cleanInstagramUrl(toAbsUrl(a.getAttribute("href")));
      if (cleaned) return cleaned;
    }
    return "";
  }

  function cleanInstagramUrl(urlStr) {
    try {
      const u = new URL(urlStr);
      const m = u.pathname.match(/^\/(reel|reels|p)\/([A-Za-z0-9_-]+)/i);
      if (m) {
        const kind = m[1].toLowerCase() === "p" ? "p" : "reel";
        return `https://www.instagram.com/${kind}/${m[2]}/`;
      }
    } catch {
      // ignore
    }
    return "";
  }

  function computeInstagramCarouselVideoIndex(videoEl, postContainer) {
    if (!postContainer) return 1;
    const listItem = videoEl.closest("li");
    const list = listItem?.closest("ul");
    if (!list) return 1;

    // Count which slide (1-based) contains this video among carousel slides.
    // Note: Instagram virtualizes some carousel DOMs, so also check indicator dots if present.
    const slides = Array.from(list.querySelectorAll(":scope > li")).filter(
      (li) => li.querySelector("video, img")
    );
    if (slides.length <= 1) return 1;

    // Count video-only slides up to the active slide (yt-dlp indexes downloadable video entries in a post).
    let videoSlideIdx = 0;
    for (const li of slides) {
      if (li.querySelector("video")) {
        videoSlideIdx++;
      }
      if (li === listItem || li.contains(videoEl)) {
        return Math.max(1, videoSlideIdx);
      }
    }
    return 1;
  }

  // ---------------------------------------------------------------------------
  // TikTok Resolver (Direct Video, For You / Following Feed, Profile Grid)
  // ---------------------------------------------------------------------------
  function resolveTikTok(target, stack, info) {
    if (info?.linkUrl && /\/video\/\d+/i.test(info.linkUrl)) {
      return {
        matched: true,
        url: cleanTikTokUrl(info.linkUrl),
        mediaIndex: 1,
        platform: "TikTok",
      };
    }

    const linkEl = target?.closest?.('a[href*="/video/"]');
    if (linkEl) {
      const cleaned = cleanTikTokUrl(toAbsUrl(linkEl.getAttribute("href")));
      if (cleaned) {
        return { matched: true, url: cleaned, mediaIndex: 1, platform: "TikTok" };
      }
    }

    const videoEl = findVideoInStack(target, stack) || findNearbyTikTokVideo(target, stack);
    if (!videoEl) {
      return { matched: false, platform: "TikTok" };
    }

    // 1. Direct video page: /@user/video/123456
    if (/\/@[^/]+\/video\/\d+/i.test(location.pathname)) {
      return {
        matched: true,
        url: cleanTikTokUrl(location.href),
        mediaIndex: 1,
        platform: "TikTok",
      };
    }

    // 2. Feed item container (For You / Following / Search)
    const item =
      videoEl.closest(
        'article, [data-e2e="recommend-list-item-container"], [data-e2e="user-post-item"], [class*="DivItemContainer"], [class*="DivContentContainer"]'
      ) || document;

    const directLink = item.querySelector('a[href*="/video/"]');
    if (directLink) {
      const cleaned = cleanTikTokUrl(toAbsUrl(directLink.getAttribute("href")));
      if (cleaned) {
        return { matched: true, url: cleaned, mediaIndex: 1, platform: "TikTok" };
      }
    }

    // 3. Reconstruct canonical TikTok URL from xgwrapper-<n>-<videoId> + author @handle link inside feed item
    const videoId = extractTikTokVideoId(videoEl, item);
    if (videoId) {
      const authorLink = item.querySelector('a[href^="/@"]');
      let handle = "_";
      if (authorLink) {
        const hm = authorLink.getAttribute("href")?.match(/^\/(@[^/?#]+)/);
        if (hm) handle = hm[1];
      }
      return {
        matched: true,
        url: `https://www.tiktok.com/${handle}/video/${videoId}`,
        mediaIndex: 1,
        platform: "TikTok",
      };
    }

    return { matched: false, platform: "TikTok" };
  }

  function findNearbyTikTokVideo(target, stack) {
    const candidates = [target, ...stack].filter(Boolean);
    for (const el of candidates) {
      let cur = el;
      for (let depth = 0; depth < 6 && cur && cur !== document.body; depth++) {
        if (cur.tagName === "VIDEO") return cur;
        if (cur.tagName === "ARTICLE") break;
        const vid = cur.querySelector("video");
        if (vid) {
          const rect = vid.getBoundingClientRect();
          if (
            rect.width > 0 &&
            rect.height > 0 &&
            lastClick.x >= rect.left - 12 &&
            lastClick.x <= rect.right + 12 &&
            lastClick.y >= rect.top - 12 &&
            lastClick.y <= rect.bottom + 12
          ) {
            return vid;
          }
        }
        cur = cur.parentElement;
      }
    }
    return null;
  }

  function extractTikTokVideoId(videoEl, item) {
    let cur = videoEl;
    for (let i = 0; i < 8 && cur && cur !== document.body; i++) {
      if (cur.id) {
        const m = cur.id.match(/xgwrapper-\d+-(\d{10,})/i) || cur.id.match(/(\d{15,22})/);
        if (m) return m[1];
      }
      for (const attr of ["data-video-id", "data-item-id", "data-aweme-id"]) {
        const val = cur.getAttribute?.(attr);
        if (val && /^\d{10,}$/.test(val)) return val;
      }
      cur = cur.parentElement;
    }
    const wrapper = item.querySelector('[id^="xgwrapper-"]');
    if (wrapper) {
      const m = wrapper.id.match(/xgwrapper-\d+-(\d{10,})/i);
      if (m) return m[1];
    }
    return "";
  }

  function cleanTikTokUrl(urlStr) {
    try {
      const u = new URL(urlStr);
      const m = u.pathname.match(/^\/(@[^/]+|_)\/video\/(\d+)/i);
      if (m) {
        return `https://www.tiktok.com/${m[1]}/video/${m[2]}`;
      }
    } catch {
      // ignore
    }
    return "";
  }

  // ---------------------------------------------------------------------------
  // Generic / Fallback Resolver for all other yt-dlp supported sites
  // ---------------------------------------------------------------------------
  function resolveGeneric(target, stack, info, showOnAllPages) {
    // 1. Right-click on a link to a known media site or direct video file
    if (info?.linkUrl) {
      try {
        const lu = new URL(info.linkUrl);
        if (
          (lu.protocol === "http:" || lu.protocol === "https:") &&
          (hostMatches(lu.hostname, KNOWN_LINK_HOSTS) || DIRECT_MEDIA_EXT_RE.test(lu.pathname))
        ) {
          return {
            matched: true,
            url: lu.href,
            mediaIndex: 1,
            platform: lu.hostname.replace(/^www\./, ""),
          };
        }
      } catch {
        // ignore
      }
    }

    // 1b. Right-click on a direct animated .gif <img> element
    const imgEl =
      target?.tagName === "IMG"
        ? target
        : stack.find((el) => el && el.tagName === "IMG");
    const gifImgUrl =
      (info?.srcUrl && /\.gif(\?|$)/i.test(info.srcUrl) && info.srcUrl) ||
      (imgEl?.currentSrc && /\.gif(\?|$)/i.test(imgEl.currentSrc) && imgEl.currentSrc) ||
      (imgEl?.src && /\.gif(\?|$)/i.test(imgEl.src) && imgEl.src) ||
      "";
    if (gifImgUrl && /^https?:\/\//i.test(gifImgUrl)) {
      return {
        matched: true,
        url: gifImgUrl,
        mediaIndex: 1,
        platform: location.hostname.replace(/^www\./, ""),
        isGif: true,
      };
    }

    // 2. Right-click on (or over) an HTML5 <video> element or Reddit/Twitch/Vimeo player
    const videoEl = findVideoInStack(target, stack);
    const inPlayer =
      Boolean(videoEl) ||
      Boolean(
        target?.closest?.(
          "video, shreddit-player, [data-a-target='video-player'], .vp-video-wrapper, .video-js, .jwplayer, .plyr"
        )
      );

    if (inPlayer) {
      const directSrc = videoEl?.currentSrc || videoEl?.src || info?.srcUrl || "";
      const looksLikeGifVideo =
        Boolean(
          videoEl &&
            videoEl.loop &&
            videoEl.muted &&
            (/\.gifv?(\?|$)|tenor\.com|giphy\.com|tweet_video/i.test(directSrc) ||
              /tenor\.com|giphy\.com/i.test(location.hostname) ||
              Boolean(target?.closest?.('[class*="gif" i], [data-testid*="gif" i]')))
        );

      // On Reddit feeds, resolve the specific post permalink instead of /r/... feed URL!
      if (hostMatches(location.hostname, ["reddit.com"])) {
        const post = target?.closest?.("shreddit-post, [data-testid='post-container']");
        const permalink =
          post?.getAttribute?.("permalink") ||
          post?.querySelector?.('a[href*="/comments/"]')?.getAttribute?.("href");
        if (permalink) {
          return {
            matched: true,
            url: toAbsUrl(permalink),
            mediaIndex: 1,
            platform: "Reddit",
            isGif: looksLikeGifVideo,
          };
        }
      }

      // If it's a direct non-blob <video src="https://..."> on an unknown site, prefer pageUrl on known platforms,
      // otherwise use the direct video src if it's a direct media file, else pageUrl.
      if (
        !hostMatches(location.hostname, KNOWN_LINK_HOSTS) &&
        directSrc &&
        /^https?:\/\//i.test(directSrc) &&
        DIRECT_MEDIA_EXT_RE.test(directSrc)
      ) {
        return {
          matched: true,
          url: directSrc,
          mediaIndex: 1,
          platform: location.hostname.replace(/^www\./, ""),
          isGif: looksLikeGifVideo,
        };
      }

      return {
        matched: true,
        url: location.href,
        mediaIndex: 1,
        platform: location.hostname.replace(/^www\./, ""),
        isGif: looksLikeGifVideo,
      };
    }

    // 3. Optional power-user setting: allow page-wide context menu fallback on any website
    if (showOnAllPages) {
      return {
        matched: true,
        url: info?.linkUrl || location.href,
        mediaIndex: 1,
        platform: location.hostname.replace(/^www\./, ""),
      };
    }

    return { matched: false, platform: location.hostname };
  }

  // ---------------------------------------------------------------------------
  // Master Dispatcher
  // ---------------------------------------------------------------------------
  function resolveContext(targetElementId, info, showOnAllPages) {
    let target = null;
    if (typeof targetElementId === "number" && browser?.menus?.getTargetElement) {
      try {
        target = browser.menus.getTargetElement(targetElementId);
      } catch {
        target = null;
      }
    }
    if (!target && Date.now() - lastClick.timestamp < 2000) {
      target = lastClick.target;
    }

    const stack = getClickStack(target);
    const host = location.hostname.toLowerCase();

    if (hostMatches(host, ["x.com", "twitter.com"])) {
      return resolveX(target, stack, info);
    }
    if (hostMatches(host, ["youtube.com", "youtu.be"])) {
      return resolveYouTube(target, stack, info);
    }
    if (hostMatches(host, ["instagram.com"])) {
      return resolveInstagram(target, stack, info);
    }
    if (hostMatches(host, ["tiktok.com"])) {
      return resolveTikTok(target, stack, info);
    }

    return resolveGeneric(target, stack, info, Boolean(showOnAllPages));
  }

  // Expose resolver to sibling content script (custom_menu.js) in the isolated extension world.
  globalThis.__rcdlResolveAtEvent = function resolveAtEvent(event) {
    let elements = [];
    try {
      elements = document.elementsFromPoint(event.clientX, event.clientY) || [];
    } catch {
      elements = event.target ? [event.target] : [];
    }
    const target = event.target || elements[0] || null;
    lastClick = {
      x: event.clientX,
      y: event.clientY,
      target,
      elements,
      timestamp: Date.now(),
    };

    const anchor = target?.closest?.("a[href]") || elements.find((el) => el?.tagName === "A" && el.href);
    const videoEl = findVideoInStack(target, elements);
    const imgEl = target?.tagName === "IMG" ? target : elements.find((el) => el?.tagName === "IMG");
    const info = {
      linkUrl: anchor?.href || "",
      srcUrl: videoEl?.currentSrc || videoEl?.src || imgEl?.currentSrc || imgEl?.src || "",
      pageUrl: location.href,
      mediaType: videoEl ? "video" : imgEl ? "image" : "",
    };

    const host = location.hostname.toLowerCase();
    let res;
    if (hostMatches(host, ["x.com", "twitter.com"])) {
      res = resolveX(target, elements, info);
    } else if (hostMatches(host, ["youtube.com", "youtu.be"])) {
      res = resolveYouTube(target, elements, info);
    } else if (hostMatches(host, ["instagram.com"])) {
      res = resolveInstagram(target, elements, info);
    } else if (hostMatches(host, ["tiktok.com"])) {
      res = resolveTikTok(target, elements, info);
    } else {
      res = resolveGeneric(target, elements, info, false);
    }

    return {
      ...res,
      pageUrl: location.href,
    };
  };

  browser.runtime.onMessage.addListener((msg) => {
    if (!msg || typeof msg !== "object") return undefined;

    if (msg.type === "RESOLVE_CONTEXT") {
      try {
        const res = resolveContext(msg.targetElementId, msg.info || {}, msg.showOnAllPages);
        return Promise.resolve({
          ...res,
          isPrimaryPlatform: isPrimaryPlatform(location.hostname),
          pageUrl: location.href,
        });
      } catch (err) {
        return Promise.resolve({
          matched: false,
          error: String(err),
          pageUrl: location.href,
        });
      }
    }

    return undefined;
  });
})();
