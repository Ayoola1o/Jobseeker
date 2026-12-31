import asyncio
import os
import unittest
from unittest.mock import AsyncMock, patch

import httpx
from fastapi.testclient import TestClient

import main


class CrawlTests(unittest.IsolatedAsyncioTestCase):
    async def test_prioritizes_labelled_footer_links_and_checks_unlinked_about_page(self):
        fixtures = [
            ('<footer><a href="/where-to-find-us">Contact Us</a></footer>',
             "/where-to-find-us", '<p>hello [at] example [dot] com</p>', 2),
            ('<footer><a href="/our-company">About Us</a></footer>',
             "/our-company", '<a href="mailto:hello%40example.com">Write to us</a>', 2),
            ("<p>Homepage</p>", "/about-us", "<p>hello&#64;example.com</p>", 2),
            ('<footer><a href="mailto:hello%40example.com">Email us</a></footer>',
             "/", "", 1),
        ]
        for home, contact_path, contact_html, max_pages in fixtures:
            with self.subTest(path=contact_path):
                def respond(request):
                    path = request.url.path
                    if path == "/robots.txt":
                        return httpx.Response(404)
                    if path == "/":
                        return httpx.Response(200, headers={"content-type": "text/html"}, text=home)
                    if path == contact_path:
                        return httpx.Response(200, headers={"content-type": "text/html"}, text=contact_html)
                    return httpx.Response(404)

                client = httpx.AsyncClient(transport=httpx.MockTransport(respond))
                with (
                    patch.object(main.httpx, "AsyncClient", return_value=client),
                    patch.object(main, "checked_url", side_effect=lambda url, origin: url),
                ):
                    pages = await main.crawl_public_site("https://example.com/", max_pages)
                self.assertEqual(pages[-1].url, "https://example.com" + contact_path)
                self.assertIn("hello@example.com", pages[-1].emails)

    async def test_crawl_keeps_completed_pages_when_a_later_page_stalls(self):
        requests = []

        async def respond(request):
            requests.append(request.url.path)
            if request.url.path == "/robots.txt":
                return httpx.Response(200, text="User-agent: *\nDisallow: /blocked")
            if request.url.path == "/":
                links = "".join(f'<a href="/page-{index}">Page</a>' for index in range(20))
                return httpx.Response(200, headers={"content-type": "text/html"}, text=(
                    '<a href="/contact">Contact</a><a href="/blocked">Blocked</a>'
                    '<a href="https://other.example/">Other site</a>' + links
                ))
            await asyncio.sleep(10)
            self.fail("The crawl did not cancel the stalled fetch")

        client = httpx.AsyncClient(transport=httpx.MockTransport(respond))
        with (
            patch.object(main.httpx, "AsyncClient", return_value=client),
            patch.object(main, "CRAWL_BUDGET_SECONDS", 1.0),
            patch.object(main, "checked_url", side_effect=lambda url, origin: url) as validate,
        ):
            pages = await main.crawl_public_site("https://example.com/", 5)
        self.assertEqual([page.url for page in pages], ["https://example.com/"])
        self.assertEqual(requests, ["/robots.txt", "/", "/contact"])
        self.assertEqual(validate.call_count, 3)


class ResearchContractTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)
        token = patch.dict(os.environ, {"WORKER_TOKEN": "fixture-token"})
        token.start()
        self.addCleanup(token.stop)
        self.headers = {"Authorization": "Bearer fixture-token"}
        self.business = {"website": "https://example.com", "name": "Fixture"}
        self.page = main.extract_page(
            "https://example.com/contact",
            "<html><title>Contact</title><body><a href='mailto:hello@example.com'>Email us</a></body></html>",
        )

    def test_health_and_auth(self):
        self.assertEqual(self.client.get("/healthz").json()["status"], "ok")
        reply = self.client.post("/v1/research", json={"business": self.business, "contacts_only": True})
        self.assertEqual(reply.status_code, 401)

    def test_contacts_without_gemini_or_tavily(self):
        with (
            patch.object(main, "crawl_public_site", AsyncMock(return_value=[self.page])) as crawl,
            patch.object(main, "search_web", AsyncMock()) as search,
            patch.object(main, "summarize_research", AsyncMock()) as summarize,
        ):
            reply = self.client.post(
                "/v1/research", headers=self.headers,
                json={"business": self.business, "contacts_only": True, "max_pages": 3},
            )
        self.assertEqual(reply.status_code, 200)
        self.assertEqual(reply.json()["candidateContacts"], [
            {"email": "hello@example.com", "url": self.page.url, "domainMatch": True},
        ])
        self.assertEqual(reply.json()["sources"][0]["url"], self.page.url)
        crawl.assert_awaited_once_with(self.business["website"], 3)
        search.assert_not_awaited()
        summarize.assert_not_awaited()

    def test_full_research_returns_evidence_when_analysis_fails(self):
        request = {"business": self.business}
        reply = self.client.post("/v1/research", headers=self.headers, json=request)
        self.assertEqual(reply.status_code, 422)
        request["gemini_api_key"] = "fixture-key"
        with (
            patch.object(main, "crawl_public_site", AsyncMock(return_value=[self.page])),
            patch.object(main, "search_web", AsyncMock(return_value=[])),
            patch.object(main, "summarize_research", AsyncMock(return_value={
                "summary": "Fixture analysis", "findings": [], "reason": "",
            })) as summarize,
        ):
            reply = self.client.post("/v1/research", headers=self.headers, json=request)
            self.assertEqual(reply.status_code, 200)
            self.assertEqual(reply.json()["summary"], "Fixture analysis")
            summarize.side_effect = RuntimeError("provider unavailable")
            reply = self.client.post("/v1/research", headers=self.headers, json=request)
            self.assertEqual(reply.status_code, 200)
            self.assertEqual(reply.json()["analysisStatus"], "unavailable")
            self.assertEqual(reply.json()["sources"][0]["url"], self.page.url)
            self.assertEqual(reply.json()["candidateContacts"][0]["email"], "hello@example.com")
            self.assertIsNone(reply.json()["contact"])
            summarize.side_effect = TimeoutError
            reply = self.client.post("/v1/research", headers=self.headers, json=request)
            self.assertEqual(reply.status_code, 200)
            self.assertEqual(reply.json()["analysisStatus"], "unavailable")
            self.assertIn("timed out", reply.json()["reason"])
            summarize.reset_mock()
            reply = self.client.post("/v1/research", headers=self.headers, json={**request, "analysis_timeout_ms": 0})
            self.assertEqual(reply.json()["analysisStatus"], "unavailable")
            self.assertEqual(reply.json()["sources"][0]["url"], self.page.url)
            summarize.assert_not_called()

    def test_contact_extraction_ignores_signup_placeholders_and_social_handles(self):
        page = main.extract_page("https://example.com/", """
            <footer><input type="email" placeholder="user@example.com">
            <a href="https://social.example.com/@example">@example@social.example.com</a>
            <a href="mailto:hello@example.com">Contact us</a></footer>
        """)
        self.assertEqual(page.emails, ["hello@example.com"])

    def test_malformed_tavily_response_preserves_crawled_evidence(self):
        transport = httpx.MockTransport(
            lambda request: httpx.Response(200, json={"results": [None]}, request=request),
        )
        search_client = httpx.AsyncClient(transport=transport)
        with (
            patch.object(main.httpx, "AsyncClient", return_value=search_client),
            patch.object(main, "crawl_public_site", AsyncMock(return_value=[self.page])),
            patch.object(main, "summarize_research", AsyncMock(return_value={
                "summary": "Crawled evidence", "findings": [], "reason": "",
            })),
        ):
            reply = self.client.post("/v1/research", headers=self.headers, json={
                "business": self.business, "gemini_api_key": "fixture-key", "tavily_api_key": "fixture-search-key",
            })
        self.assertEqual(reply.status_code, 200)
        self.assertEqual([source["url"] for source in reply.json()["sources"]], [self.page.url])
