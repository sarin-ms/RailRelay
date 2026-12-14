import type { Feed } from "../shared/notice.ts";

const main = document.querySelector("main")!;
async function showFeed() {
  const response = await fetch("/api/notices" + location.search);
  if (!response.ok) throw new Error("Feed unavailable");
  const feed: Feed = await response.json();
  main.textContent = feed.items.length ? "" : "No notices published yet.";
  for (const notice of feed.items) {
    const item = document.createElement("p");
    item.textContent = [notice.number, notice.name, notice.status, notice.change].join(" · ");
    main.append(item);
  }
}

showFeed().catch(() => { main.textContent = "Unable to load notices."; });
