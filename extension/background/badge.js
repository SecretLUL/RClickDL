/**
 * Controls the Firefox toolbar action badge for non-intrusive download status feedback.
 */
export class BadgeController {
  constructor() {
    this.flashTimer = null;
  }

  updateActive(activeJobs) {
    if (this.flashTimer) {
      clearTimeout(this.flashTimer);
      this.flashTimer = null;
    }

    const list = Array.from(activeJobs.values());
    if (list.length === 0) {
      this.clear();
      return;
    }

    let text = String(list.length);
    if (list.length === 1) {
      const job = list[0];
      if (job.stage === "merging") {
        text = "MP4";
        if (job.mode === "audio") text = "AUD";
      } else if (typeof job.percent === "number" && job.percent > 0) {
        text = `${Math.min(99, Math.round(job.percent))}%`;
      } else {
        text = "…";
      }
    }

    this._set(text, "#2563eb");
  }

  flashSuccess(activeJobs) {
    if (activeJobs.size > 0) {
      this.updateActive(activeJobs);
      return;
    }
    this._flash("✓", "#16a34a", 3500);
  }

  flashError(activeJobs) {
    if (activeJobs.size > 0) {
      this.updateActive(activeJobs);
      return;
    }
    this._flash("!", "#dc2626", 5000);
  }

  clear() {
    if (this.flashTimer) {
      clearTimeout(this.flashTimer);
      this.flashTimer = null;
    }
    browser.action.setBadgeText({ text: "" }).catch(() => {});
  }

  _flash(text, color, durationMs) {
    if (this.flashTimer) {
      clearTimeout(this.flashTimer);
    }
    this._set(text, color);
    this.flashTimer = setTimeout(() => {
      this.flashTimer = null;
      browser.action.setBadgeText({ text: "" }).catch(() => {});
    }, durationMs);
  }

  _set(text, bgColor) {
    browser.action.setBadgeText({ text }).catch(() => {});
    browser.action.setBadgeBackgroundColor({ color: bgColor }).catch(() => {});
    if (browser.action.setBadgeTextColor) {
      browser.action.setBadgeTextColor({ color: "#ffffff" }).catch(() => {});
    }
  }
}
