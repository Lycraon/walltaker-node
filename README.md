# Walltaker Node

## What is it?

Walltaker is inspired by the [WallClaimer](https://www.wallclaimer.com/) app, which allows you to set the wallpaper of
your friend's phones. This however leads to some weird cases where people post stuff that'd be on your metaphorical
blacklist. With that in mind, we wanted it to be restricted to e621.net results, with an enforced blacklist. This keeps
you in control, but not _too much_ control.

Walltaker Node is a javascript port and continuation of the original Walltaker project by pupgray (https://github.com/pupgray/walltaker)

Existing Rails databases are upgraded automatically by the Compose `migrate`
service. See [supported legacy versions and the upgrade process](docs/legacy-database-upgrade.md).

Docker Compose deployments automatically identify their checked-out Git commit
in the website footer. See [deployment metadata, Dokploy settings and verification](docs/deployment-metadata.md).

Interest tags are checked automatically against a local e621 catalog refreshed
on API startup. See [tag validation, updates and resource use](docs/e621-tag-catalog.md).

The complete Ionicons collection is served from local assets. See
[icon builds and profile rendering](docs/local-icons.md).

## Clients

A client is required to set the wallpaper of a device. Here are some made by the awesome community!

#### Desktop

| Client                                                                                             | Platforms                                                                                 |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [Walltaker Desktop Client](https://github.com/GGtheKitty/Walltaker-Desktop-Client/releases/latest) | Windows / Linux                                                                           |
| [Lycraon's Wallpaper Engine Client](https://github.com/Lycraon/Walltaker-for-WallpaperEngine)      | [Wallpaper Engine](https://store.steampowered.com/app/431960/Wallpaper_Engine/) (Windows) |
| [Popout Viewer](https://github.com/FerretPaws/WalltakerPopOutViewer/releases/latest)               | Windows                                                                                   |

#### Mobile

| Client                                                                                    | Platforms |
| ----------------------------------------------------------------------------------------- | --------- |
| [Gios' Client](https://github.com/gios2/Walltaker-Changer/releases/latest)                | Android   |
| [GG's Android Widget](https://github.com/GGtheKitty/GGs-Walltaker-Widget/releases/latest) | Android   |
| [iOS Widget](https://github.com/PawCorp/walltaker/blob/main/ios.md#ios-widget)            | iOS       |

## API Guide

_Make your own client!_

You can make your own Walltaker client! A user should be able to supply any link ID, that you can then use to open a websocket to that instance. The server sends the current wallpaper when the subscription opens, then sends a new wallpaper whenever the link changes.

---

### Connect To A Link

🔓/🔑 API key required when the link owner enables **Require API key** under Abilities

Open a WebSocket connection to Walltaker at wss://walltaker.lycraon.online/cable, then subscribe to LinkChannel. Supply the user's link ID as link_id (or id). Both numeric and custom link IDs are accepted.

For protected links, supply the link owner's account API key when opening the socket:
`wss://walltaker.lycraon.online/cable?api_key=YOUR_API_KEY`.
Native clients can instead send `Authorization: Bearer YOUR_API_KEY` or `X-API-Key: YOUR_API_KEY` in the handshake. The key is authenticated once per connection; subscription identifiers stay unchanged. Missing, empty, or invalid keys leave the socket anonymous and do not prevent connections to unprotected links. Protected link subscriptions receive `reject_subscription` unless the connection supplied the owner's valid key, before any wallpaper data is sent or the link is marked online. Browser sessions do not replace this key. API features that require a valid key remain unavailable with an invalid key.

Enabling this ability immediately disconnects every socket subscribed to that link, including authenticated clients. Clients reconnect using the same URL and protocol with the owner's API key. Other links are unaffected unless they share the disconnected socket. The option is off by default.

You can also pass a client identifier during subscription, however this will only appear on the site if a site admin adds your client identifier to the list of clients.

#### Response:

```json
{
  "success": true, // should always return true unless something went wrong
  "id": 1, // The ID, you already know this
  "expires": "2026-12-31T00:00:00.000Z", // Expiry timestamp, will be inaccessible after this time
  "username": "gray", // The user this refers to, queryable at the /api/user/[username] endpoint.
  "terms": "I'm trying out something new, break this please! :)", // Open text field for user to describe terms of posting
  "blacklist": "feet blood", // e621 style blacklist
  "post_url": "https://static1.e621.net/data/5d/87/5d87428c4839b0dc7d585b87a25af61a.png", // Full size post image
  "post_url_backup": "https://walltaker.com/e621-media?token=SIGNED_TOKEN", // Full size post image running through the host server, for clients who cant provide referers
  "post_thumbnail_url": "https://static1.e621.net/data/preview/5d/87/5d87428c4839b0dc7d585b87a25af61a.jpg", // Thumnail size post image
  "post_description": "", // E621 post description
  "created_at": "2022-03-08T01:01:50.142Z", // Timestamp of link creation
  "updated_at": "2026-10-18T12:00:00.000Z", // Timestamp of last update from the server (should be close to current time UTC, unless something went wrong)
  "set_by": "name", // the username of the user who set the wallpaper (or null if anon)
  "response_type": "horny", // response type used, "horny" | "disgust" | "came", see chart below
  "response_text": "mmph nice", // text used in the response alongside the type, if any
  "online": true // if this link has been pinged recently
}
```

---

### POST `https://www.walltaker.com/api/links/[id]/response.json`

🔑 Requires user's API Key

Set a response for a given link. There are 3 kinds of responses.

| `type`      | Shown In UI as | Effect                                                                                |
| ----------- | -------------- | ------------------------------------------------------------------------------------- |
| `"horny"`   | Love it        | User who set wallpaper gets notification, response `text` displayed on link in webapp |
| `"disgust"` | Hate it        | User who set wallpaper gets notification, wallpaper rolled back to previous image     |
| `"came"`    | Came           | User who set wallpaper gets notification, response `text` displayed on link in webapp |
| `"ok"`      | Thanks         | User who set wallpaper gets notification, response `text` displayed on link in webapp |

⚠️ A disgust response rolls the wallpaper back to the previous image and sends the changed state over the WebSocket. If no previous image exists, post_url and post_thumbnail_url become null.

#### Request:

The body must be a valid JSON string, like shown below

```http request
POST https://www.walltaker.com/api/links/[id]/response.json HTTP/1.1
Content-Type: application/json;
{
  "api_key": "23unFe3i",  // User's API key, always 8 characters long, REQUIRED
  "type": "horny",        // "horny" | "disgust" | "came", horny will be used if not supplied
  "text": "mmph nice"    // User's supplied text, an empty string will be used if not supplied
}
```

A successful request returns HTTP 200 and the link JSON below. Unlike a WebSocket link update, this response has no success field. set_by is omitted when no setter is recorded, and post_description is omitted when blank or truncated to 100 characters when present. An invalid API key returns 403, an invalid reaction type returns 400, and a missing link returns 404; these errors contain a message field.

#### Response:

```json
{
  "id": 1,
  "expires": "2026-12-31T00:00:00.000Z",
  "username": "gray",
  "terms": "I'm trying out something new, break this please! :)",
  "blacklist": "feet blood",
  "post_url": "https://static1.e621.net/data/5d/87/5d87428c4839b0dc7d585b87a25af61a.png",
  "post_url_backup": "https://walltaker.lycraon.online/e621-media?token=SIGNED_TOKEN",
  "post_thumbnail_url": "https://static1.e621.net/data/preview/5d/87/5d87428c4839b0dc7d585b87a25af61a.jpg",
  "created_at": "2022-03-08T01:01:50.142Z",
  "updated_at": "2026-10-18T12:00:00.000Z",
  "set_by": "apple",
  "response_type": "horny",
  "response_text": "mmph nice",
  "online": true
}
```

---

### Watch User Status

🔓/🔐 API key required for some, but not all data

Get details about this user's status such as if they're online, a friend, or the currently authenticated user for a given session. Used on an existing link websocket connection.

ℹ️ The links array contains public, unexpired (or never-expiring) links. Each entry excludes success and set_by; post_description is omitted when blank and truncated to 100 characters when present. friend and self are included only when an API key or browser session authenticates the viewer. The field master contains the users owner's username, or false if no owner is set.

#### Response:

```json
{
  "type": "user",
  "success": true,
  "watching": true,
  "user": {
    "username": "apple", // The user's name
    "id": 24, // The user's internal ID
    "set_count": 540, // How many wallpapers this user has set for others
    "is_reporter": false,
    "is_cutie": false,
    "is_supporter": false,
    "online": true, // If the user is online, meaning they have pinged a link recently
    "authenticated": true, // If this request was authenticated with a api_key successfully
    "links": [
      // Public links owned by this user, both online and offline.
      {
        "id": 1,
        "expires": "2026-12-31T00:00:00.000Z",
        "username": "apple",
        "terms": "I'm trying out something new, break this please! :)",
        "blacklist": "feet blood",
        "post_url": "https://static1.e621.net/data/5d/87/5d87428c4839b0dc7d585b87a25af61a.png",
        "post_url_backup": "https://walltaker.lycraon.online/e621-media?token=SIGNED_TOKEN",
        "post_thumbnail_url": "https://static1.e621.net/data/preview/5d/87/5d87428c4839b0dc7d585b87a25af61a.jpg",
        "created_at": "2022-03-08T01:01:50.142Z",
        "updated_at": "2026-10-18T12:00:00.000Z",
        "response_type": "horny",
        "response_text": "mmph nice",
        "online": true
      }
    ],
    "flair": "",
    "master": false,
    "pets": [],
    "friend": true, // 🔐 If they are a friend of this api_key's user, requires api_key param.
    "self": false // 🔐 If they are logged in as this api_key's user, requires api_key param.
  }
}
```

Deployment behind Cloudflare/Dokploy: [trusted client IP configuration](docs/trusted-proxies.md).
