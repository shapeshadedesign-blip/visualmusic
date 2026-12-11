"""Hand-written interpretation appended to the generated REPORT.md.

Kept in code so a regenerated report keeps its commentary. The figures quoted are from the
run dated at the top of the report; update them when the data is refreshed.
"""

NOTES = """
## Interpretation and next steps

### Connected genre tree: GO

- Wikidata's subclass-of edges alone connect 5,682 genres, 99.6% of them in one component. DBpedia adds about 100 genres and 5,168 genre pairs Wikidata does not have, mostly stylistic origin, derivative and fusion links. The MusicBrainz dump adds 78 more connected genres (5,860 in all, 99.4% in the largest component) and 1,483 genre pairs neither of the others had, so the three sources stay complementary: only 2,511 of 15,078 pairs (17%) are held by two or more of them.
- The MusicBrainz relations are the biggest source of genre-to-genre influence (1,764 of 2,031 edges; Wikidata has 365), and they add 1,380 subgenre and 123 fusion edges to the hierarchy and fusion layers. Their direction was read from `link_type` and agrees with the other sources everywhere they overlap: 1,174 of 1,174 subclass pairs, 228 of 228 DBpedia subgenre, 59 of 59 DBpedia fusion (which also confirms the DBpedia fusion convention the earlier report only checked by eye), 98 of 98 Wikidata influence, and 486 of 491 DBpedia stylistic-origin pairs.
- The tree is dense but noisy, and the new edges make it denser: 39.5% of all genres (46.1% of those with a parent, up from 43.5%) have two or more parents, there are still three small cycles, and a few Wikidata parent edges are plain wrong (a Dominican genre under an Indian hip hop line, for example). Treat the data as a graph and draw a spanning tree with the parent rule in the hierarchy section. That rule now leaves 17 genres to a human (22 before).
- 789 genres (12% of the 6,649) still have no edge at all, down from 867. Of the 74 genres only MusicBrainz has, 67 now connect and 54 join the main component; the rest stay isolated. What would reduce the remainder: the gap filler from the plan (LLM edges with a quoted sentence and a human approving), and dropping genres that are really place or form labels ("music of ...").

### Genre dating: NO-GO as a complete layer, workable as a partial one

- 32.2% of connected genres (29.1% of all genres) have a date, up from 29.5% (26.4%). Wikidata inception gives 22.7%; the other Wikidata date fields add 0.4 points; DBpedia's cultural-origins field adds about 6 points; the MusicBrainz artist-derived dates add 179 genres (about 3 points). Where both sources give a date, Wikidata and DBpedia agree within 10 years 89% of the time.
- The artist-derived dates are a weaker signal than the other two: against Wikidata inception 66% are within 10 years and 85% within 25, against DBpedia 69% and 89%, median difference about zero, but many genres differ by more than 10 years in either direction. They are kept because they need no text parsing and cover genres that have artists but no encyclopedic date, and they rank last. Requiring two artists within ten years of each other (so one wrong date cannot date a genre) removes 535 of 1,361 candidates and raises agreement by 3 to 8 points.
- Dates cluster in 1950 to 2000, so an era slider would look right for modern genres and thin for the older folk and regional families.
- To reach the 50% line I would, in order: (1) inherit a labelled "derived" date range from dated parents and stylistic origins (a genre is not older than its origin); (2) date the root families coarsely by hand (about 75 roots); (3) have the LLM gap filler propose a year from each Wikipedia lead with a quoted sentence, human approved. MusicBrainz genre tags on releases are CC BY-NC-SA and stay excluded; the artist route above uses only core, CC0 tables, and first release dates are rebuilt from release events because `release_group_meta` lives in the non-commercial derived dump.

### Artist influence: NO-GO against 5,000, with a caveat on the count

- All 9,851 Wikidata influenced-by rows between two MusicBrainz-linked artists are already in. Raising the sitelink threshold or fetching more artists will not add edges; the edges are the limit.
- 5,590 artists sit on an influence edge, but 1,492 of them carry no musician flag, and the best-sitelinked of those are plainly not musicians (Jesus Christ, Shakespeare, Einstein, Aristotle, Putin). Requiring both ends to be flagged musicians gives 3,956. That filter is a lower bound, because some real musicians lack a genre or occupation statement, so the true figure lies between 3,956 and 5,590. Only 897 artists have five or more links, so the connected core is thin.
- DBpedia gives nothing here: musicians carry influence only as free infobox text.
- Options: allow edges where one end has no MusicBrainz ID and resolve it through other IDs on the Wikidata item; add ListenBrainz similarity as a separate "related" type (plan); use the LLM-proposed edges with human approval; or accept a smaller, famous-act-first artist layer and say so in the interface. The best-connected artists are the Beatles, Bowie, Dylan, the Clash and similar Western acts, as the plan expected.

### Data quality items found

- DBpedia mints extra resources for infobox sections (`Heavy_metal_music__Heavy_metal__1`). They were duplicates of real genres; 166 were folded into their page's node and the rest are kept.
- Wikidata mixes geography into the genre tree ("music of ..." items are instances of music genre), which makes "regional music" the largest root (about 3,900 descendants).
- The fusion direction follows DBpedia's property (the listing genre is the parent). I checked a few cases by eye; it has not been verified against Wikipedia infoboxes.
- The core dump is the practical way to get MusicBrainz genre relations: the web API does not serve them. One 7.8 GB stream took 7 minutes 21 seconds, the kept tables are 1.7 GB as Parquet (the `url` table alone is 0.75 GB and is the first thing to drop if disk matters), and a rebuild from the cache and Parquet takes about five seconds.
- Wikidata's SPARQL endpoint was the slow part: deep OFFSET paging over the 52,000 notable artists timed out, so that set is fetched by sitelink-count ranges instead. The first full fetch took about 25 minutes of wall time; reruns from the cache take about three seconds.
"""
