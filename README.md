# VidHaul

**A full-stack video/audio processing project built with Node.js, Express, JavaScript, yt-dlp, and FFmpeg.**

VidHaul connects a browser interface to metadata inspection, video-quality selection, audio conversion, and file delivery. It supports individual videos, Shorts, and playlist inspection. The application integrates existing media tools and focuses on the API, interface, processing lifecycle, and deployment work around them.

[Portfolio case study](https://shashankdev.tech/#work)

## What the implementation demonstrates

- Separate metadata and playlist-inspection endpoints from video and audio delivery.
- Group available video formats for quality selection and offer audio-format choices.
- Run yt-dlp as a child process with argument arrays; use FFmpeg for video/audio merging and audio conversion.
- Bound download work with processing timeouts and return explicit API errors.
- Stream completed files to the HTTP response and remove temporary files after completion or stream errors.
- Package the application and media dependencies in Docker, with Render deployment configuration.

## Main components

| Component | Responsibility |
| --- | --- |
| `public/` | Browser interface, format selection, and API integration |
| `server/server.js` | Express API, media subprocesses, file streaming, and cleanup |
| `Dockerfile` | Node.js, Python, yt-dlp, FFmpeg, and application packaging |
| `render.yaml` | Hosting configuration |

## API surface

| Method | Route | Purpose |
| --- | --- | --- |
| POST | `/api/info` | Inspect video metadata and available formats |
| POST | `/api/playlist-info` | Inspect playlist entries |
| GET | `/api/download` | Process and deliver a video file |
| GET | `/api/download-audio` | Convert and deliver an audio file |

## Run locally

Install Node.js, Python, FFmpeg, and yt-dlp, with the media tools available on your system path.

```sh
npm ci
npm start
```

Open **http://localhost:4000**. Set `PORT` to use another port. The server also serves the browser interface.

## Run with Docker

```sh
docker build -t vidhaul .
docker run --rm -p 4000:4000 vidhaul
```

The image includes the media tools. Downloads use temporary container storage.

## Project scope

This is a personal full-stack project. Media access and available formats depend on the upstream service and installed media-tool versions. Automated test coverage and production service-level guarantees are not claimed.
