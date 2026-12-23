const withUrl = (source, url) => source.replaceAll('WALLTAKER_SOCKET_URL', JSON.stringify(url));

export const javascriptExample = (url) =>
  withUrl(
    String.raw`// npm install @rails/actioncable; bundle this module for your browser client.
import { createConsumer } from "@rails/actioncable";

async function setWallpaper(url) {
  // Replace this stub with your download and platform-specific wallpaper code.
  // Reject/throw if either step fails; resolve only after applying the wallpaper.
  console.log("Set wallpaper to", url);
}

// Protected links: append ?api_key=YOUR_URL_ENCODED_API_KEY to the socket URL.
const consumer = createConsumer(WALLTAKER_SOCKET_URL);
let currentPostUrl = null;
let latestLink = null;
let applying = false;
let watchedUser = null;

async function applyLatest() {
  if (applying) return;
  applying = true;
  try {
    while (latestLink) {
      const link = latestLink;
      if (!link.post_url) { currentPostUrl = null; break; }
      if (link.post_url === currentPostUrl) break;
      const urls = [...new Set([link.post_url, link.post_url_backup].filter(Boolean))];
      let applied = false;
      for (const url of urls) {
        try {
          await setWallpaper(url);
          currentPostUrl = link.post_url; // Keep the primary URL even after a backup download.
          applied = true;
          break;
        } catch (error) {
          console.warn("Wallpaper download/application failed", error);
        }
      }
      if (!applied && latestLink === link) {
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
    }
  } finally {
    applying = false;
  }
}

// Action Cable handles protocol pings, reconnects and resubscription.
const subscription = consumer.subscriptions.create(
  { channel: "LinkChannel", link_id: 1, client: "My Walltaker Client/1.0.0" },
  {
    connected() {
      if (watchedUser) this.perform("watch_user", watchedUser);
    },
    rejected() { console.error("Link subscription rejected"); },
    received(link) {
      if (!link || typeof link !== "object") return;
      if (link.type === "user") { console.log("User status", link); return; }
      if (!link.success) { console.error(link.why || "Link unavailable"); return; }
      if (!("post_url" in link)) return;
      latestLink = link;
      void applyLatest(); // Serialize wallpaper work without blocking incoming updates.
    }
  }
);

function watchUser(username, apiKey) {
  watchedUser = { username, api_key: apiKey };
  subscription.perform("watch_user", watchedUser);
}`,
    url,
  );

export const pythonExample = (url) =>
  withUrl(
    String.raw`# python -m pip install "websockets>=14"
import asyncio
import json
from contextlib import suppress
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed


def set_wallpaper(url):
    # Replace this stub with your download and platform-specific wallpaper code.
    # Raise if either step fails; return only after applying the wallpaper.
    print(f"Set wallpaper to {url}")


async def main():
    current_post_url = None
    latest_link = None
    changed = asyncio.Event()
    identifier = json.dumps({
        "channel": "LinkChannel", "link_id": 1,
        "client": "My Walltaker Client/1.0.0",
    })

    async def apply_latest():
        nonlocal current_post_url
        while True:
            await changed.wait()
            changed.clear()
            while latest_link is not None:
                link = latest_link
                post_url = link.get("post_url")
                if not post_url:
                    current_post_url = None
                    break
                if post_url == current_post_url:
                    break
                urls = dict.fromkeys(filter(None, [post_url, link.get("post_url_backup")]))
                applied = False
                for url in urls:
                    try:
                        # Keep downloads and platform calls off the socket's event loop.
                        await asyncio.to_thread(set_wallpaper, url)
                        current_post_url = post_url
                        applied = True
                        break
                    except Exception as error:
                        print(f"Wallpaper download/application failed: {error}")
                if not applied and latest_link is link:
                    try:
                        await asyncio.wait_for(changed.wait(), timeout=5)
                    except asyncio.TimeoutError:
                        pass
                    changed.clear()

    worker = asyncio.create_task(apply_latest())
    try:
        # The library answers native WebSocket pings and backs off on connection errors.
        # Protected links: add additional_headers={"Authorization": "Bearer YOUR_API_KEY"}.
        async for socket in connect(WALLTAKER_SOCKET_URL,
                                    subprotocols=["actioncable-v1-json"],
                                    max_size=16 * 1024 * 1024):
            try:
                async for raw_message in socket:
                    try:
                        envelope = json.loads(raw_message)
                    except (json.JSONDecodeError, UnicodeDecodeError):
                        continue
                    if not isinstance(envelope, dict):
                        continue
                    kind = envelope.get("type")
                    if kind == "welcome":
                        await socket.send(json.dumps({"command": "subscribe", "identifier": identifier}))
                        continue
                    if kind == "disconnect":
                        if envelope.get("reconnect") is False:
                            print("Server stopped this connection:", envelope.get("reason"))
                            return
                        break
                    if kind == "reject_subscription":
                        print("Link subscription rejected")
                        return
                    if kind is not None or envelope.get("identifier") != identifier:
                        continue  # Includes JSON pings and subscription confirmations.
                    link = envelope.get("message")
                    if not isinstance(link, dict) or link.get("type") == "user":
                        continue
                    if link.get("success") is False:
                        print(link.get("why", "Link unavailable"))
                        return
                    if link.get("success") is True and "post_url" in link:
                        latest_link = link
                        changed.set()
            except ConnectionClosed as error:
                print(f"Connection lost: {error}")
            finally:
                await socket.close()
            await asyncio.sleep(1)  # Also bound retries after clean server disconnects.
    finally:
        worker.cancel()
        with suppress(asyncio.CancelledError):
            await worker


if __name__ == "__main__":
    asyncio.run(main())`,
    url,
  );

export const cppExample = (url) =>
  withUrl(
    String.raw`// C++17; link IXWebSocket with TLS support, nlohmann_json and threads.
#include <chrono>
#include <condition_variable>
#include <exception>
#include <iostream>
#include <mutex>
#include <string>
#include <thread>
#include <vector>
#include <nlohmann/json.hpp>
#include <ixwebsocket/IXNetSystem.h>
#include <ixwebsocket/IXWebSocket.h>

using json = nlohmann::json;

void set_wallpaper(const std::string& url) {
  // Replace this stub with your download and platform-specific wallpaper code.
  // Throw if either step fails; return only after applying the wallpaper.
  std::cout << "Set wallpaper to " << url << std::endl;
}

int main() {
  ix::initNetSystem();
  ix::WebSocket socket;
  socket.setUrl(WALLTAKER_SOCKET_URL);
  // Protected links: socket.setExtraHeaders({{"Authorization", "Bearer YOUR_API_KEY"}});
  socket.addSubProtocol("actioncable-v1-json");
  socket.enablePong();
  socket.enableAutomaticReconnection();
  socket.setMinWaitBetweenReconnectionRetries(1000);
  socket.setMaxWaitBetweenReconnectionRetries(30000);
  const auto identifier = json{
    {"channel", "LinkChannel"}, {"link_id", 1},
    {"client", "My Walltaker Client/1.0.0"}
  }.dump();

  std::mutex mutex;
  std::condition_variable changed;
  json latest_link;
  bool pending = false, stopping = false;
  std::thread worker([&] {
    std::string current_post_url;
    while (true) {
      json link;
      {
        std::unique_lock<std::mutex> lock(mutex);
        changed.wait(lock, [&] { return stopping || pending; });
        if (stopping) return;
        link = latest_link;
        pending = false;
      }
      const std::string post_url = link["post_url"].is_string()
        ? link["post_url"].get<std::string>() : "";
      if (post_url.empty()) { current_post_url.clear(); continue; }
      if (post_url == current_post_url) continue;
      std::vector<std::string> urls{post_url};
      if (link.contains("post_url_backup") && link["post_url_backup"].is_string()) {
        const auto backup = link["post_url_backup"].get<std::string>();
        if (!backup.empty() && backup != post_url) urls.push_back(backup);
      }
      bool applied = false;
      for (const auto& url : urls) {
        try {
          set_wallpaper(url); // Runs off the socket thread so pongs aren't delayed.
          current_post_url = post_url;
          applied = true;
          break;
        } catch (const std::exception& error) {
          std::cerr << "Wallpaper download/application failed: " << error.what() << std::endl;
        }
      }
      if (!applied) {
        std::unique_lock<std::mutex> lock(mutex);
        changed.wait_for(lock, std::chrono::seconds(5), [&] { return stopping || pending; });
        if (!stopping && !pending) { latest_link = link; pending = true; }
      }
    }
  });

  socket.setOnMessageCallback([&](const ix::WebSocketMessagePtr& msg) {
    if (msg->type != ix::WebSocketMessageType::Message) return;
    const auto envelope = json::parse(msg->str, nullptr, false);
    if (!envelope.is_object()) return;
    const auto type = envelope.find("type");
    if (type != envelope.end()) {
      if (*type == "welcome") {
        socket.send(json{{"command", "subscribe"}, {"identifier", identifier}}.dump());
      } else if (*type == "disconnect" || *type == "reject_subscription") {
        if (*type == "reject_subscription" ||
            (envelope.contains("reconnect") && envelope["reconnect"] == false)) {
          socket.disableAutomaticReconnection();
        }
        socket.close();
      }
      return; // Includes JSON pings and subscription confirmations.
    }
    if (!envelope.contains("identifier") || envelope["identifier"] != identifier) return;
    const auto message = envelope.find("message");
    if (message == envelope.end() || !message->is_object()) return;
    const auto& link = *message;
    if (link.contains("type")) return; // User-status messages aren't wallpaper updates.
    if (!link.contains("success") || link["success"] != true) {
      std::cerr << "Link unavailable: " << link.dump() << std::endl;
      return;
    }
    if (!link.contains("post_url") || !(link["post_url"].is_null() || link["post_url"].is_string())) return;
    {
      std::lock_guard<std::mutex> lock(mutex);
      latest_link = link;
      pending = true;
    }
    changed.notify_one();
  });

  socket.start();
  std::cin.get();
  socket.stop();
  {
    std::lock_guard<std::mutex> lock(mutex);
    stopping = true;
  }
  changed.notify_one();
  worker.join();
  ix::uninitNetSystem();
}`,
    url,
  );
