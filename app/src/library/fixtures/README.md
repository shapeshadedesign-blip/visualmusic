# Fixtures

The `spotify-*.json` files have the shape of Spotify Web API responses (`/me/top/artists`, `/me/player/recently-played`)
as documented, including fields the app ignores. They were written by hand: no real account or network call was
involved, and the artist ids are made up (valid in form, belonging to nobody). Replace them with recorded responses
once the live spike has been run. They include a page with a `next` link, an artist with an empty name and an item
whose id is not a Spotify id, so the validation paths are exercised.
