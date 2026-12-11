import unittest

from pipeline.albums import pick, titles, urls

SPOTIFY_ID = "4aawyAB9vmqN3uQ7FjRGTy"
OLAK = "OLAK5uy_nGrcVU3yJkfK1d0pjyQrZ4xgM3xqjLuLs"


class SpotifyUrls(unittest.TestCase):
    def test_album_url_gives_the_id(self):
        self.assertEqual(urls.extract(f"https://open.spotify.com/album/{SPOTIFY_ID}"), ("spotify", SPOTIFY_ID))

    def test_tracking_query_and_intl_and_embed_forms_give_the_same_id(self):
        for url in (f"https://open.spotify.com/album/{SPOTIFY_ID}?si=abc123",
                    f"https://open.spotify.com/intl-pt/album/{SPOTIFY_ID}",
                    f"http://open.spotify.com/embed/album/{SPOTIFY_ID}"):
            self.assertEqual(urls.extract(url), ("spotify", SPOTIFY_ID), url)

    def test_track_artist_episode_and_prerelease_urls_are_not_albums(self):
        for kind in ("track", "artist", "episode", "prerelease", "playlist"):
            self.assertIsNone(urls.extract(f"https://open.spotify.com/{kind}/{SPOTIFY_ID}"), kind)

    def test_id_of_the_wrong_length_is_rejected(self):
        self.assertIsNone(urls.extract("https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGT"))
        self.assertIsNone(urls.extract(f"https://open.spotify.com/album/{SPOTIFY_ID}x"))


class AppleUrls(unittest.TestCase):
    def test_modern_url_with_slug_gives_the_last_segment(self):
        self.assertEqual(urls.extract("https://music.apple.com/us/album/abbey-road/1441164426"), ("apple", "1441164426"))

    def test_slug_that_is_a_number_does_not_become_the_id(self):
        self.assertEqual(urls.extract("https://music.apple.com/us/album/2112/1440839330"), ("apple", "1440839330"))

    def test_slugless_modern_url(self):
        self.assertEqual(urls.extract("https://music.apple.com/gb/album/1441164426"), ("apple", "1441164426"))
        self.assertEqual(urls.extract("https://music.apple.com/album/1441164426"), ("apple", "1441164426"))

    def test_old_itunes_url_with_id_prefix(self):
        self.assertEqual(urls.extract("https://itunes.apple.com/us/album/abbey-road/id1441164426"), ("apple", "1441164426"))
        self.assertEqual(urls.extract("https://itunes.apple.com/album/id1441164426"), ("apple", "1441164426"))

    def test_indonesian_storefront_is_not_mistaken_for_an_id_prefix(self):
        self.assertEqual(urls.extract("https://itunes.apple.com/id/album/x/id123456789"), ("apple", "123456789"))

    def test_track_parameter_is_ignored_and_the_album_id_is_kept(self):
        self.assertEqual(urls.extract("https://music.apple.com/us/album/x/1441164426?i=1441164431&uo=4"), ("apple", "1441164426"))

    def test_percent_encoded_slug_and_geo_and_classical_hosts(self):
        self.assertEqual(urls.extract("https://music.apple.com/fr/album/d%C3%A9j%C3%A0-vu/12345678"), ("apple", "12345678"))
        self.assertEqual(urls.extract("https://geo.itunes.apple.com/us/album/x/id12345678?mt=1"), ("apple", "12345678"))
        self.assertEqual(urls.extract("https://classical.music.apple.com/us/album/123456789"), ("apple", "123456789"))

    def test_empty_slug_segment(self):
        self.assertEqual(urls.extract("https://itunes.apple.com/us/album//id12345678"), ("apple", "12345678"))

    def test_view_album_query_form(self):
        self.assertEqual(urls.extract("https://itunes.apple.com/WebObjects/MZStore.woa/wa/viewAlbum?id=12345678&ign-mpt=uo%3D4"),
                         ("apple", "12345678"))
        self.assertIsNone(urls.extract("https://itunes.apple.com/WebObjects/MZStore.woa/wa/viewAlbum?id=abc"))

    def test_artist_video_podcast_audiobook_preorder_and_slug_only_urls_are_rejected(self):
        for url in ("https://music.apple.com/us/artist/the-beatles/136975",
                    "https://music.apple.com/us/music-video/x/1234567",
                    "https://podcasts.apple.com/us/podcast/x/id1234567",
                    "https://books.apple.com/us/audiobook/x/id1234567",
                    "https://itunes.apple.com/us/preorder/id1234567",
                    "https://music.apple.com/us/album/abbey-road"):
            self.assertIsNone(urls.extract(url), url)


class TidalUrls(unittest.TestCase):
    def test_all_documented_album_forms(self):
        for url in ("https://tidal.com/album/79914998", "https://tidal.com/browse/album/79914998",
                    "https://listen.tidal.com/album/79914998", "https://store.tidal.com/album/79914998",
                    "https://store.tidal.com/us/album/79914998", "http://tidal.com/us/store/album/79914998",
                    "http://tidal.com/store/album/79914998", "http://listen.tidalhifi.com/album/79914998",
                    "https://tidal.com/album/79914998/u", "https://tidal.com/album/79914998?utm=x"):
            self.assertEqual(urls.extract(url), ("tidal", "79914998"), url)

    def test_track_artist_video_and_non_numeric_ids_are_rejected(self):
        for url in ("https://tidal.com/track/79914998", "https://tidal.com/browse/track/79914998",
                    "https://tidal.com/artist/3566", "https://tidal.com/video/123",
                    "https://tidal.com/album/abc", "https://tidal.com/album/",
                    "https://tidal.com/browse/playlist/album/123"):
            self.assertIsNone(urls.extract(url), url)

    def test_bandcamp_album_with_tidal_in_the_name_is_not_tidal(self):
        self.assertIsNone(urls.extract("https://thetidalcharm.bandcamp.com/album/something"))


class YoutubeUrls(unittest.TestCase):
    def test_album_playlist_on_music_and_www_hosts(self):
        for url in (f"https://music.youtube.com/playlist?list={OLAK}", f"https://www.youtube.com/playlist?list={OLAK}",
                    f"http://music.youtube.com/playlist?list={OLAK}&feature=share",
                    f"https://www.youtube.com/watch?v=abcdefghijk&list={OLAK}"):
            self.assertEqual(urls.extract(url), ("youtube", OLAK), url)

    def test_ordinary_playlists_videos_and_channels_are_rejected(self):
        for url in ("https://www.youtube.com/playlist?list=PLabcdefghijklmnopqrstuvwxyz012345",
                    "https://www.youtube.com/watch?v=abcdefghijk",
                    "https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv",
                    f"https://music.youtube.com/channel/{OLAK}",
                    "https://music.youtube.com/playlist?list=OLAK5uy_short"):
            self.assertIsNone(urls.extract(url), url)


class UrlEdgeCases(unittest.TestCase):
    def test_garbage_is_ignored_without_raising(self):
        for url in (None, "", "   ", "not a url", "ftp://open.spotify.com/album/" + SPOTIFY_ID,
                    "/album/" + SPOTIFY_ID, "https://", "https://[bad", 5, b"https://tidal.com/album/1",
                    "https://example.com/album/79914998", "https://deezer.com/album/79914998"):
            self.assertIsNone(urls.extract(url), repr(url))

    def test_whitespace_and_upper_case_host_are_tolerated(self):
        self.assertEqual(urls.extract(f"  HTTPS://OPEN.SPOTIFY.COM/album/{SPOTIFY_ID}  "), ("spotify", SPOTIFY_ID))

    def test_only_the_id_is_returned_never_the_url(self):
        platform, found = urls.extract("https://music.apple.com/us/album/abbey-road/1441164426?i=1")
        self.assertEqual((platform, found), ("apple", "1441164426"))


class NormaliseTitle(unittest.TestCase):
    def same(self, a, b):
        self.assertEqual(titles.normalise_title(a), titles.normalise_title(b), (a, b))

    def different(self, a, b):
        self.assertNotEqual(titles.normalise_title(a), titles.normalise_title(b), (a, b))

    def test_case_accents_and_punctuation_do_not_matter(self):
        self.same("Déjà Vu", "deja vu")
        self.same("Sgt. Pepper's Lonely Hearts Club Band", "Sgt Peppers Lonely Hearts Club Band")
        self.same("Zoot Allures!", "ZOOT ALLURES")

    def test_ampersand_and_and_are_the_same(self):
        self.same("Rock & Roll", "Rock and Roll")

    def test_edition_qualifiers_are_dropped(self):
        self.same("Abbey Road", "Abbey Road (Remastered)")
        self.same("Abbey Road", "Abbey Road [Super Deluxe Edition]")
        self.same("Abbey Road", "Abbey Road - Remastered 2009")
        self.same("Abbey Road", "Abbey Road: Deluxe Edition")
        self.same("Abbey Road", "Abbey Road (Deluxe) [Remastered 2019]")

    def test_other_qualifiers_keep_albums_apart(self):
        self.different("Songs, Pt. 1", "Songs, Pt. 2")
        self.different("Blue", "Blue (Live)")
        self.different("Songs in the Key of Life", "Songs in the Key of Life Vol. 2")

    def test_titles_in_other_scripts_do_not_collapse(self):
        self.different("夜に駆ける", "群青")
        self.different("Бог", "Дом")

    def test_title_of_only_punctuation_is_not_empty_and_stays_distinct(self):
        self.assertTrue(titles.normalise_title("!!!"))
        self.different("!!!", "???")

    def test_edition_word_inside_a_real_title_is_kept(self):
        self.assertTrue(titles.normalise_title("Deluxe"))
        self.different("Deluxe", "Super")


class SecondaryTypeGuess(unittest.TestCase):
    def test_live_titles(self):
        for t in ("Live at Wembley", "Live in Japan", "Live from the Fillmore", "Alive in Paris (Live)", "Blue - Live",
                  "Live!", "Live", "Rust Never Sleeps Live", "MTV Unplugged", "Apple Music Live: Brent Faiyaz",
                  "Greatest Rock in Concert", "BBC Sessions", "Live 1975", "Recorded ‘live’ in San Francisco",
                  "LIVE FROM THE MGM MUSIC HALL"):
            self.assertEqual(titles.secondary_guess(t), "live", t)

    def test_compilation_titles(self):
        for t in ("Greatest Hits", "The Best of Queen", "Best Of", "The Very Best of Fleetwood Mac", "The Singles Collection",
                  "Anthology 1", "The Essential Bob Dylan", "The Complete Studio Albums", "Rarities", "B-Sides",
                  "Retrospective", "The Best", "Hits", "Complete Best", "Box Set"):
            self.assertEqual(titles.secondary_guess(t), "compilation", t)

    def test_soundtrack_and_remix_titles(self):
        self.assertEqual(titles.secondary_guess("Drag Me to Hell (Original Motion Picture Soundtrack)"), "soundtrack")
        self.assertEqual(titles.secondary_guess("Blue Neighbourhood (The Remixes)"), "remix")

    def test_ordinary_titles_that_contain_similar_words_are_not_flagged(self):
        for t in ("Alive 2007", "Live Through This", "Love Lives Forever", "Best Kept Secret", "The Bestiary",
                  "Olive Garden", "Delivery", "The Lonesome Crowded West", "Abbey Road", "Concerto for Orchestra",
                  "Collective Soul", "Hit Me Hard and Soft", "Anthem", "Singles Going Steady"):
            self.assertIsNone(titles.secondary_guess(t), t)

    def test_matching_is_case_insensitive(self):
        self.assertEqual(titles.secondary_guess("GREATEST HITS"), "compilation")
        self.assertEqual(titles.secondary_guess("live AT the bbc"), "live")


def g(gid, title, year=None, ids=None, ptype="Album", barcode=None):
    return pick.Group(gid=gid, title=title, primary_type=ptype, year=year, ids=ids or {}, barcode=barcode)


class TopAlbums(unittest.TestCase):
    def test_groups_with_a_streaming_link_come_before_earlier_groups_without(self):
        got = pick.top_albums([g("a", "Early", 1970), g("b", "Later", 1990, {"spotify": SPOTIFY_ID})])
        self.assertEqual([x.title for x in got], ["Later", "Early"])

    def test_then_earliest_year_then_title(self):
        got = pick.top_albums([g("a", "B", 1980), g("b", "A", 1980), g("c", "Z", 1970)])
        self.assertEqual([x.title for x in got], ["Z", "A", "B"])

    def test_undated_group_sorts_after_dated_ones(self):
        got = pick.top_albums([g("a", "Undated"), g("b", "Dated", 2020)])
        self.assertEqual([x.title for x in got], ["Dated", "Undated"])

    def test_suspected_live_and_compilation_titles_come_last_even_with_links(self):
        got = pick.top_albums([g("a", "Greatest Hits", 1970, {"apple": "1"}), g("b", "Studio", 1990),
                               g("c", "Live at Wembley", 1980, {"apple": "2"})])
        self.assertEqual([x.title for x in got], ["Studio", "Greatest Hits", "Live at Wembley"])

    def test_flagged_album_is_kept_when_the_artist_has_nothing_else(self):
        self.assertEqual([x.title for x in pick.top_albums([g("a", "Live at Wembley", 1980)])], ["Live at Wembley"])

    def test_duplicate_normalised_titles_keep_the_better_ranked_one(self):
        got = pick.top_albums([g("a", "Abbey Road (Remastered)", 2009), g("b", "Abbey Road", 1969, {"spotify": SPOTIFY_ID}),
                               g("c", "ABBEY ROAD", 1969)])
        self.assertEqual([x.gid for x in got], ["b"])

    def test_at_most_six_albums(self):
        got = pick.top_albums([g(str(i), f"T{i}", 1960 + i) for i in range(10)])
        self.assertEqual([x.title for x in got], [f"T{i}" for i in range(6)])

    def test_eps_only_when_there_is_no_album(self):
        eps = [g("e", "An EP", 2000, ptype="EP")]
        self.assertEqual([x.gid for x in pick.top_albums(eps + [g("a", "Album", 2010)])], ["a"])
        self.assertEqual([x.gid for x in pick.top_albums(eps)], ["e"])

    def test_nothing_in_nothing_out(self):
        self.assertEqual(pick.top_albums([]), [])

    def test_ranking_does_not_depend_on_input_order(self):
        groups = [g(str(i), f"T{i % 3}", 1970 + i % 4, {"spotify": SPOTIFY_ID} if i % 2 else {}) for i in range(8)]
        self.assertEqual(pick.top_albums(groups), pick.top_albums(list(reversed(groups))))


class StartHere(unittest.TestCase):
    def artist(self, name, years):
        return [g(f"{name}{y}", f"{name} {y}", y) for y in years]

    def test_takes_each_artists_two_earliest_albums_and_lists_the_tour_early_to_late(self):
        got = pick.start_here([self.artist("a", [1990, 1970, 2000]), self.artist("b", [1960, 1985])])
        self.assertEqual([x.gid for x in got], ["b1960", "a1970", "b1985", "a1990"])

    def test_stops_at_six_and_prefers_the_most_notable_artists(self):
        artists = [self.artist(c, [1970, 1980]) for c in "abcd"]
        got = pick.start_here(artists)
        self.assertEqual(len(got), 6)
        self.assertEqual({x.gid[0] for x in got}, {"a", "b", "c"})

    def test_a_shared_album_is_listed_once(self):
        shared = g("s", "Shared", 1970)
        got = pick.start_here([[shared, g("a", "A", 1980)], [shared, g("b", "B", 1990)]])
        self.assertEqual(sorted(x.gid for x in got), ["a", "b", "s"])

    def test_flagged_albums_are_skipped_unless_they_are_all_there_is(self):
        mixed = [g("x", "Live at Wembley", 1960), g("y", "Studio", 1990)]
        self.assertEqual([x.gid for x in pick.start_here([mixed])], ["y"])
        self.assertEqual([x.gid for x in pick.start_here([[g("x", "Live at Wembley", 1960)]])], ["x"])

    def test_no_artists_gives_no_list(self):
        self.assertEqual(pick.start_here([]), [])


class Barcodes(unittest.TestCase):
    def test_valid_upc_and_ean(self):
        self.assertEqual(pick.clean_barcode("036000291452"), "036000291452")
        self.assertEqual(pick.clean_barcode("4006381333931"), "4006381333931")

    def test_ean_with_a_leading_zero_is_stored_as_the_upc(self):
        self.assertEqual(pick.clean_barcode("0036000291452"), "036000291452")
        self.assertEqual(pick.clean_barcode("00036000291452"), "036000291452")

    def test_spaces_and_hyphens_are_removed(self):
        self.assertEqual(pick.clean_barcode(" 4006 3813-33931 "), "4006381333931")

    def test_bad_check_digit_wrong_length_letters_zeros_and_empty_are_none(self):
        for raw in ("036000291453", "03600029145", "40063813339", "40063813339311", "04006381333x31", "000000000000",
                    "", None, "٣٦٠٠٠٢٩١٤٥٢"):
            self.assertIsNone(pick.clean_barcode(raw), repr(raw))

    def test_most_common_valid_barcode_wins(self):
        self.assertEqual(pick.pick_barcode([("4006381333931", 20000101), ("036000291452", 19990101),
                                            ("4006381333931", 20010101), (None, None), ("junk", 19800101)]),
                         "4006381333931")

    def test_tie_goes_to_the_earlier_release_then_the_smaller_code(self):
        self.assertEqual(pick.pick_barcode([("4006381333931", 20050101), ("036000291452", 19990101)]), "036000291452")
        self.assertEqual(pick.pick_barcode([("4006381333931", None), ("036000291452", None)]), "036000291452")

    def test_no_valid_barcode_keeps_none(self):
        self.assertIsNone(pick.pick_barcode([(None, 2000), ("", None), ("123", 1999)]))

    def test_most_common_id_with_ties_to_the_smaller(self):
        from collections import Counter
        self.assertEqual(pick.pick_id(Counter({"b": 2, "a": 1})), "b")
        self.assertEqual(pick.pick_id(Counter({"b": 1, "a": 1})), "a")
        self.assertIsNone(pick.pick_id(Counter()))


if __name__ == "__main__":
    unittest.main()
