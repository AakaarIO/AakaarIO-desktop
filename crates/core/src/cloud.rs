//! The person's AakaarIO account: signing in, staying signed in, and their credits. Signing in
//! happens on the website, in the person's browser. The app never sees a password, and the UI
//! never sees the token; only the core talks to the server.

use std::collections::BTreeMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use aakaar_protocol::{Account, AccountNews, CatalogAsk, CatalogKind, CatalogUse};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use reqwest::{Client, RequestBuilder, Response, StatusCode, redirect};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::sync::watch;

use crate::{Error, lock};

const SERVER: &str = "https://aakaario.com";
/// How the link starts that the website opens the app with.
const LINK: &str = "aakaario://connect";

pub struct Cloud {
    server: String,
    /// Whether the session outlives the app.
    keeps: bool,
    client: OnceLock<Client>,
    /// Outer `None`: the system's password store was not asked yet.
    session: Mutex<Option<Option<Session>>>,
    /// The try to sign in that the browser is busy with.
    pending: Mutex<Option<Pending>>,
    /// Told of every change. Holds why signing in from the browser failed, if it just did.
    changes: watch::Sender<Option<String>>,
}

#[derive(Clone)]
struct Session {
    email: String,
    token: String,
}

impl Session {
    fn to_text(&self) -> String {
        json!({ "email": self.email, "token": self.token }).to_string()
    }

    fn from_text(text: &str) -> Option<Self> {
        let kept: Value = serde_json::from_str(text).ok()?;
        Some(Self {
            email: kept["email"].as_str()?.into(),
            token: kept["token"].as_str()?.into(),
        })
    }
}

/// PKCE: the website gets only the hash of `verifier`, and the server gives the session to
/// whoever has the verifier itself. A code that someone else reads is of no use to them.
#[derive(Clone)]
struct Pending {
    verifier: String,
    /// Comes back in the link, to show that the link answers this try.
    state: String,
}

impl Default for Cloud {
    fn default() -> Self {
        // Only in development: in a release this would send people to a website of someone else.
        #[cfg(debug_assertions)]
        if let Ok(server) = std::env::var("AAKAAR_API_URL") {
            return Self::at(server, false);
        }
        Self::at(SERVER.into(), true)
    }
}

impl Cloud {
    fn at(server: String, keeps: bool) -> Self {
        Self {
            server,
            keeps,
            client: OnceLock::new(),
            session: Mutex::default(),
            pending: Mutex::default(),
            changes: watch::Sender::new(None),
        }
    }

    /// Who is signed in, as far as this computer knows. Does not ask the server.
    pub fn account(&self) -> Result<Account, Error> {
        Ok(match self.session()? {
            Some(Session { email, .. }) => Account::SignedIn { email },
            None => Account::SignedOut,
        })
    }

    /// Sends who is signed in: now, and after every change.
    pub async fn follow(&self, send: impl Fn(&AccountNews)) {
        let mut changes = self.changes.subscribe();
        let mut problem = None; // An old one is not news.
        loop {
            let account = self.account().unwrap_or(Account::SignedOut);
            send(&AccountNews { account, problem });
            if changes.changed().await.is_err() {
                return;
            }
            problem = changes.borrow_and_update().clone();
        }
    }

    /// The address of the website's page that signs this app in.
    pub fn begin(&self) -> Result<String, Error> {
        let verifier = random(32)?;
        let state = random(16)?;
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(&verifier));
        let address = format!(
            "{}/desktop/connect?challenge={challenge}&state={state}",
            self.server
        );
        *lock(&self.pending) = Some(Pending { verifier, state });
        Ok(address)
    }

    /// The link is not something the person typed, so nobody waits for the answer of this.
    pub async fn opened_with(&self, link: &str) {
        if let Err(error) = self.finish(link).await {
            self.changes.send_replace(Some(error.to_string()));
        }
    }

    /// `answer` is the link the website opened the app with, or its code alone.
    pub async fn finish(&self, answer: &str) -> Result<Account, Error> {
        let answer = answer.trim();
        let Some(pending) = lock(&self.pending).clone() else {
            return Err(Error::Cloud("Start signing in from this app first.".into()));
        };
        let code = match answer.strip_prefix(LINK) {
            Some(rest) => {
                let query = rest.trim_start_matches('/').trim_start_matches('?');
                let part = |name| {
                    let mut parts = query.split('&').filter_map(|part| part.split_once('='));
                    parts.find_map(|(key, value)| (key == name).then_some(value))
                };
                if part("state") != Some(&pending.state) {
                    return Err(Error::Cloud(
                        "That sign-in link does not belong to the last try. Please start again."
                            .into(),
                    ));
                }
                part("code").unwrap_or_default()
            }
            None => answer,
        };
        // The letters of a signed token.
        let plain = |c: char| c.is_ascii_alphanumeric() || "-_.".contains(c);
        if !(16..=1000).contains(&code.len()) || !code.chars().all(plain) {
            return Err(Error::Cloud(
                "That does not look like a code from the website.".into(),
            ));
        }
        let form = json!({ "code": code, "verifier": pending.verifier });
        let request = self.client().post(self.url("user/auth/desktop/token"));
        let response = send(request.json(&form)).await?;
        let status = response.status();
        let answer: Value = response.json().await.unwrap_or_default();
        let session = match (answer["token"].as_str(), answer["email"].as_str()) {
            (Some(token), Some(email)) if status.is_success() => Session {
                email: email.into(),
                token: token.into(),
            },
            _ => return Err(refused(status)),
        };
        if self.keeps {
            store::save(SERVER, &session.to_text())?;
        }
        *lock(&self.pending) = None;
        *lock(&self.session) = Some(Some(session));
        self.changes.send_replace(None);
        self.account()
    }

    pub fn sign_out(&self) -> Result<(), Error> {
        if self.keeps {
            store::remove(SERVER)?;
        }
        *lock(&self.session) = Some(None);
        self.changes.send_replace(None);
        Ok(())
    }

    /// What the person can spend.
    pub async fn credits(&self) -> Result<f64, Error> {
        let request = self.client().get(self.url("credits/wallet"));
        let (status, answer) = self.ask(request).await?;
        match answer["available"].as_f64() {
            Some(credits) if status.is_success() => Ok(credits),
            _ => Err(failed(status)),
        }
    }

    /// The Blueprint agent's plan for what the person described: pages, data, API and database,
    /// as the server gives it. Costs credits.
    pub async fn blueprint(&self, description: &str) -> Result<Value, Error> {
        let request = self.client().post(self.url("blueprint/generate"));
        let request = request.json(&json!({ "description": description }));
        // A model writes the answer, which takes a while.
        let (status, mut answer) = self.ask(request.timeout(Duration::from_secs(240))).await?;
        if status.is_success() && answer["blueprint"].is_object() {
            return Ok(answer["blueprint"].take());
        }
        let mut said = ["message", "detail", "error"].iter();
        let said = said
            .find_map(|key| answer[*key].as_str())
            .or_else(|| answer["error"]["message"].as_str());
        Err(match (status.as_u16(), said) {
            (429, _) => Error::Cloud("Too many AI requests. Wait a minute and try again.".into()),
            (402 | 403 | 409 | 422 | 503, Some(said)) => Error::Cloud(said.into()),
            _ => failed(status),
        })
    }

    /// The templates of the website, and what the person did with them.
    pub async fn catalog(&self, ask: CatalogAsk) -> Result<Value, Error> {
        const FILTERS: [&str; 13] = [
            "collection",
            "kind",
            "source",
            "ids",
            "q",
            "category",
            "style",
            "framework",
            "tier",
            "device",
            "sort",
            "page",
            "page_size",
        ];
        // It becomes a part of the address.
        let checked = |id: String| {
            let plain = |c: char| c.is_ascii_alphanumeric() || "-_.".contains(c);
            let fits = (1..=100).contains(&id.len()) && id.chars().all(plain);
            fits.then_some(id)
                .ok_or_else(|| Error::Cloud("That is not in the catalog.".into()))
        };
        let get = |path: &str| self.client().get(self.url(path));
        let named = |kind: CatalogKind| match kind {
            CatalogKind::Template => "template",
            CatalogKind::Asset => "asset",
        };
        let page = |path: &str, filters: BTreeMap<String, String>| {
            let filters: Vec<_> = filters
                .into_iter()
                .filter(|(key, value)| FILTERS.contains(&&**key) && !value.is_empty())
                .collect();
            get(path).query(&filters)
        };
        let (request, open) = match ask {
            CatalogAsk::Templates { filters } => (page("catalog/templates", filters), true),
            CatalogAsk::Assets { filters } => (page("catalog/assets", filters), true),
            CatalogAsk::Asset { id } => (get(&format!("catalog/assets/{}", checked(id)?)), true),
            CatalogAsk::Facets => (get("catalog/facets"), true),
            CatalogAsk::Favorites => (get("catalog/favorites"), false),
            CatalogAsk::Recent => (get("catalog/recent?kind=template"), false),
            CatalogAsk::Save { kind, id } => {
                let save = self.client().post(self.url("catalog/favorites"));
                let item = json!({ "kind": named(kind), "id": checked(id)? });
                (save.json(&item), false)
            }
            CatalogAsk::Unsave { kind, id } => {
                let path = format!("catalog/favorites/{}/{}", named(kind), checked(id)?);
                (self.client().delete(self.url(&path)), false)
            }
            CatalogAsk::Track { kind, id, action } => {
                let action = match action {
                    CatalogUse::View => "view",
                    CatalogUse::Use => "use",
                    CatalogUse::Copy => "copy",
                };
                let event = json!({ "kind": named(kind), "id": checked(id)?, "action": action });
                let track = self.client().post(self.url("catalog/events"));
                (track.json(&event), false)
            }
        };
        // Anyone may look at the catalog. Signed in, the server also knows whose look it is.
        let (status, answer) = if open && self.session()?.is_none() {
            let response = send(request).await?;
            (response.status(), response.json().await.unwrap_or_default())
        } else {
            self.ask(request).await?
        };
        if status.is_success() && answer.is_object() {
            return Ok(answer);
        }
        let said = answer["error"]["message"].as_str();
        Err(match said.or_else(|| answer["detail"].as_str()) {
            Some(said) if status.is_client_error() => Error::Cloud(said.into()),
            _ => failed(status),
        })
    }

    /// Asks as the person who is signed in. Signs out if the server no longer accepts the session.
    async fn ask(&self, request: RequestBuilder) -> Result<(StatusCode, Value), Error> {
        let Some(Session { token, .. }) = self.session()? else {
            return Err(Error::SignedOut);
        };
        let response = send(request.bearer_auth(&token)).await?;
        let status = response.status();
        if status == StatusCode::UNAUTHORIZED {
            // The person may have signed in again meanwhile. That session stays.
            if self.session()?.is_some_and(|now| now.token == token) {
                self.sign_out()?;
            }
            return Err(Error::SignedOut);
        }
        Ok((status, response.json().await.unwrap_or_default()))
    }

    fn session(&self) -> Result<Option<Session>, Error> {
        let mut session = lock(&self.session);
        if session.is_none() {
            let kept = if self.keeps {
                store::load(SERVER)?
            } else {
                None
            };
            // What an older version kept may not be readable. Then the person signs in again.
            *session = Some(kept.and_then(|text| Session::from_text(&text)));
        }
        Ok(session.clone().flatten())
    }

    fn url(&self, path: &str) -> String {
        format!("{}/api/v1/app/{path}", self.server)
    }

    fn client(&self) -> &Client {
        self.client.get_or_init(|| {
            Client::builder()
                .user_agent(concat!("AakaarIO-desktop/", env!("CARGO_PKG_VERSION")))
                .connect_timeout(Duration::from_secs(10))
                .timeout(Duration::from_secs(30))
                // A redirect could take the password somewhere else.
                .redirect(redirect::Policy::none())
                .build()
                .expect("the system has no TLS")
        })
    }
}

async fn send(request: RequestBuilder) -> Result<Response, Error> {
    let sent = request.send().await;
    sent.map_err(|_| {
        Error::Cloud("AakaarIO cannot be reached. Check your connection and try again.".into())
    })
}

fn failed(status: StatusCode) -> Error {
    Error::Cloud(format!(
        "AakaarIO did not answer as expected ({}). Please try again.",
        status.as_u16()
    ))
}

fn refused(status: StatusCode) -> Error {
    match status.as_u16() {
        400 | 401 | 404 | 410 | 422 => {
            Error::Cloud("That code is not valid any more. Please start again.".into())
        }
        429 => Error::Cloud("Too many attempts — please wait a minute and try again.".into()),
        _ => failed(status),
    }
}

/// Letters that fit in an address, from this many bytes that nobody can guess.
fn random(bytes: usize) -> Result<String, Error> {
    let mut random = vec![0; bytes];
    getrandom::fill(&mut random).map_err(|error| std::io::Error::other(error.to_string()))?;
    Ok(URL_SAFE_NO_PAD.encode(random))
}

/// The Windows Credential Manager. Only this Windows user can read what is in there.
#[cfg(windows)]
mod store {
    use keyring::{Entry, Error::NoEntry};

    use crate::Error;

    fn entry(name: &str) -> Result<Entry, Error> {
        Entry::new("AakaarIO", name).map_err(problem)
    }

    fn problem(error: keyring::Error) -> Error {
        Error::Io(std::io::Error::other(format!(
            "Windows Credential Manager: {error}"
        )))
    }

    pub fn load(name: &str) -> Result<Option<String>, Error> {
        match entry(name)?.get_secret() {
            Ok(secret) => Ok(String::from_utf8(secret).ok()),
            Err(NoEntry) => Ok(None),
            Err(error) => Err(problem(error)),
        }
    }

    pub fn save(name: &str, secret: &str) -> Result<(), Error> {
        let entry = entry(name)?;
        entry.set_secret(secret.as_bytes()).map_err(problem)
    }

    pub fn remove(name: &str) -> Result<(), Error> {
        match entry(name)?.delete_credential() {
            Ok(()) | Err(NoEntry) => Ok(()),
            Err(error) => Err(problem(error)),
        }
    }
}

/// Not written for this system yet: the session ends with the app, and never touches the disk.
#[cfg(not(windows))]
mod store {
    use crate::Error;

    pub fn load(_: &str) -> Result<Option<String>, Error> {
        Ok(None)
    }
    pub fn save(_: &str, _: &str) -> Result<(), Error> {
        Ok(())
    }
    pub fn remove(_: &str) -> Result<(), Error> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;

    /// A server that gives these answers in turn. Returns what it was asked.
    async fn server(
        answers: Vec<(u16, &'static str)>,
    ) -> (Cloud, tokio::task::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let asked = tokio::spawn(async move {
            let mut asked = Vec::new();
            for (status, body) in answers {
                let (mut client, _) = listener.accept().await.unwrap();
                let mut text = String::new();
                let mut part = [0; 4096];
                loop {
                    let read = client.read(&mut part).await.unwrap();
                    text += std::str::from_utf8(&part[..read]).unwrap();
                    let whole = text.split_once("\r\n\r\n").is_some_and(|(head, body)| {
                        let length = head.lines().find_map(|line| {
                            let line = line.to_lowercase();
                            line.strip_prefix("content-length: ")?.parse().ok()
                        });
                        body.len() >= length.unwrap_or(0)
                    });
                    if whole || read == 0 {
                        break;
                    }
                }
                asked.push(text);
                let length = body.len();
                let answer = format!(
                    "HTTP/1.1 {status} X\r\nlocation: /other\r\ncontent-length: {length}\r\nconnection: close\r\n\r\n{body}"
                );
                client.write_all(answer.as_bytes()).await.unwrap();
            }
            asked
        });
        (Cloud::at(address, false), asked)
    }

    const CODE: &str = "c0de-c0de-c0de-c0de";
    const SIGNED_IN: &str = r#"{"token":"T1","email":"ada@example.com"}"#;

    fn part<'a>(address: &'a str, name: &str) -> &'a str {
        let (_, rest) = address.split_once(&format!("{name}=")).unwrap();
        rest.split('&').next().unwrap()
    }

    #[tokio::test]
    async fn signs_in_with_the_link_reads_credits_and_signs_out() {
        let (cloud, asked) = server(vec![
            (200, SIGNED_IN),
            (200, r#"{"available":120,"reserved":0}"#),
        ])
        .await;
        assert_eq!(cloud.account().unwrap(), Account::SignedOut);
        let address = cloud.begin().unwrap();
        assert!(address.contains("/desktop/connect?challenge="));
        let link = format!("{LINK}/?code={CODE}&state={}", part(&address, "state"));
        cloud.opened_with(&link).await;
        let email = "ada@example.com".to_string();
        assert_eq!(cloud.account().unwrap(), Account::SignedIn { email });
        assert_eq!(cloud.credits().await.unwrap(), 120.0);
        cloud.sign_out().unwrap();
        assert_eq!(cloud.account().unwrap(), Account::SignedOut);
        assert!(matches!(cloud.credits().await, Err(Error::SignedOut)));

        let asked = asked.await.unwrap();
        assert!(asked[0].starts_with("POST /api/v1/app/user/auth/desktop/token "));
        assert!(asked[0].contains(&format!(r#""code":"{CODE}""#)));
        // Only the app has what the challenge in the address was made from.
        let (_, verifier) = asked[0].split_once(r#""verifier":""#).unwrap();
        let verifier = verifier.split('"').next().unwrap();
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier));
        assert_eq!(challenge, part(&address, "challenge"));
        assert!(asked[1].starts_with("GET /api/v1/app/credits/wallet "));
        assert!(asked[1].contains("Bearer T1"));
    }

    #[tokio::test]
    async fn refuses_what_does_not_answer_its_own_try() {
        let (cloud, asked) = server(vec![(400, "{}"), (307, ""), (200, "<html>")]).await;
        let said = |error: Result<Account, Error>| error.unwrap_err().to_string();
        assert!(said(cloud.finish(CODE).await).contains("Start signing in"));
        let first = cloud.begin().unwrap();
        let address = cloud.begin().unwrap();
        // None of these reaches the server.
        let old = format!("{LINK}?code={CODE}&state={}", part(&first, "state"));
        assert!(said(cloud.finish(&old).await).contains("last try"));
        let none = format!("{LINK}?code={CODE}");
        assert!(said(cloud.finish(&none).await).contains("last try"));
        assert!(said(cloud.finish("short").await).contains("does not look like"));
        let odd = "https://example.com/?code=aaaaaaaaaaaaaaaa";
        assert!(said(cloud.finish(odd).await).contains("does not look like"));
        // These do.
        let link = format!("{LINK}?state={}&code={CODE}", part(&address, "state"));
        assert!(said(cloud.finish(&link).await).contains("not valid any more"));
        assert!(said(cloud.finish(CODE).await).contains("307"));
        assert!(said(cloud.finish(CODE).await).contains("200"));
        assert_eq!(cloud.account().unwrap(), Account::SignedOut);
        // The redirect was not followed.
        let asked = asked.await.unwrap();
        assert_eq!(asked.len(), 3);
        assert!(asked.iter().all(|text| text.starts_with("POST ")));
    }

    #[tokio::test]
    async fn tells_who_follows_of_every_change_and_of_a_link_that_failed() {
        let (cloud, _) = server(vec![(200, SIGNED_IN)]).await;
        let cloud = std::sync::Arc::new(cloud);
        let (send, mut news) = tokio::sync::mpsc::unbounded_channel();
        let following = cloud.clone();
        let follow = tokio::spawn(async move {
            let send = |news: &AccountNews| drop(send.send(news.clone()));
            following.follow(send).await
        });
        let first = news.recv().await.unwrap();
        assert_eq!((first.account, first.problem), (Account::SignedOut, None));
        cloud.opened_with("aakaario://connect?code=x").await;
        assert!(news.recv().await.unwrap().problem.is_some());
        cloud.begin().unwrap();
        cloud.finish(CODE).await.unwrap();
        let signed_in = news.recv().await.unwrap();
        assert_ne!(signed_in.account, Account::SignedOut);
        assert_eq!(signed_in.problem, None);
        cloud.sign_out().unwrap();
        assert_eq!(news.recv().await.unwrap().account, Account::SignedOut);
        follow.abort();
    }

    #[tokio::test]
    async fn a_session_that_ended_signs_out_but_a_failing_server_does_not() {
        let (cloud, _) = server(vec![
            (200, SIGNED_IN),
            (503, ""),
            (401, r#"{"detail":"Unauthorized"}"#),
        ])
        .await;
        cloud.begin().unwrap();
        cloud.finish(CODE).await.unwrap();
        assert!(matches!(cloud.credits().await, Err(Error::Cloud(_))));
        assert_ne!(cloud.account().unwrap(), Account::SignedOut);
        assert!(matches!(cloud.credits().await, Err(Error::SignedOut)));
        assert_eq!(cloud.account().unwrap(), Account::SignedOut);
    }

    #[tokio::test]
    async fn asks_for_a_blueprint_and_says_why_there_is_none() {
        let (cloud, asked) = server(vec![
            (200, SIGNED_IN),
            (
                200,
                r#"{"blueprint":{"blueprint_id":"b1","pages":[]},"metadata":{}}"#,
            ),
            (
                402,
                r#"{"code":"NO_CREDITS","message":"You are out of credits."}"#,
            ),
            (
                500,
                r#"{"error":"Unexpected error","detail":"a secret path"}"#,
            ),
            (200, r#"{"metadata":{}}"#),
            (429, "{}"),
        ])
        .await;
        assert!(matches!(
            cloud.blueprint("a shop").await,
            Err(Error::SignedOut)
        ));
        cloud.begin().unwrap();
        cloud.finish(CODE).await.unwrap();
        assert_eq!(
            cloud.blueprint("a shop").await.unwrap()["blueprint_id"],
            "b1"
        );
        let said = |error: Result<Value, Error>| error.unwrap_err().to_string();
        assert_eq!(
            said(cloud.blueprint("a shop").await),
            "You are out of credits."
        );
        // What went wrong inside the server is not for the person.
        assert!(!said(cloud.blueprint("a shop").await).contains("secret"));
        assert!(said(cloud.blueprint("a shop").await).contains("200"));
        assert!(said(cloud.blueprint("a shop").await).contains("Too many AI requests"));
        let asked = asked.await.unwrap();
        assert!(asked[1].starts_with("POST /api/v1/app/blueprint/generate "));
        assert!(asked[1].contains("Bearer T1") && asked[1].contains(r#"{"description":"a shop"}"#));
    }

    #[tokio::test]
    async fn reads_the_catalog_and_keeps_what_the_person_saved() {
        let (cloud, asked) = server(vec![
            (200, r#"{"items":[{"id":"crm"}],"total":1}"#),
            (200, SIGNED_IN),
            (200, r#"{"items":[],"total":0}"#),
            (200, r#"{"items":[{"kind":"template","id":"crm"}]}"#),
            (200, r#"{"items":[]}"#),
            (200, r#"{"ok":true}"#),
            (404, r#"{"error":{"message":"No such template."}}"#),
            (
                200,
                r#"{"items":[{"id":"tab-bar","source":"x"}],"total":1}"#,
            ),
            (200, r#"{"id":"tab-bar","source":"x"}"#),
            (200, r#"{"items":[{"kind":"asset","id":"tab-bar"}]}"#),
            (200, r#"{"ok":true}"#),
        ])
        .await;
        let filters = |pairs: &[(&str, &str)]| CatalogAsk::Templates {
            filters: pairs
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect(),
        };
        // Without an account: the catalog is open, the rest is not.
        let all = cloud
            .catalog(filters(&[("sort", "newest"), ("evil", "1"), ("q", "")]))
            .await;
        assert_eq!(all.unwrap()["items"][0]["id"], "crm");
        assert!(matches!(
            cloud.catalog(CatalogAsk::Favorites).await,
            Err(Error::SignedOut)
        ));
        cloud.begin().unwrap();
        cloud.finish(CODE).await.unwrap();
        cloud
            .catalog(filters(&[("q", "a shop & more"), ("page", "2")]))
            .await
            .unwrap();
        let template = CatalogKind::Template;
        let save = |id: &str| CatalogAsk::Save {
            kind: template,
            id: id.into(),
        };
        let saved = cloud.catalog(save("crm")).await.unwrap();
        assert_eq!(saved["items"][0]["id"], "crm");
        let unsave = |kind, id: &str| CatalogAsk::Unsave {
            kind,
            id: id.into(),
        };
        cloud.catalog(unsave(template, "crm")).await.unwrap();
        let track = |kind, action| CatalogAsk::Track {
            kind,
            id: "crm".into(),
            action,
        };
        cloud
            .catalog(track(template, CatalogUse::Use))
            .await
            .unwrap();
        let gone = save("gone");
        assert_eq!(
            cloud.catalog(gone).await.unwrap_err().to_string(),
            "No such template."
        );
        // An id that would change the address never leaves the computer.
        let odd = unsave(template, "../../user/auth");
        assert!(cloud.catalog(odd).await.is_err());
        let odd = CatalogAsk::Asset {
            id: "a/../../user".into(),
        };
        assert!(cloud.catalog(odd).await.is_err());

        // The Gallery's assets: the same catalog, another kind.
        let assets = CatalogAsk::Assets {
            filters: [("collection", "ios"), ("source", "1"), ("evil", "1")]
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .into(),
        };
        assert_eq!(
            cloud.catalog(assets).await.unwrap()["items"][0]["source"],
            "x"
        );
        let one = CatalogAsk::Asset {
            id: "tab-bar".into(),
        };
        assert_eq!(cloud.catalog(one).await.unwrap()["source"], "x");
        let asset = CatalogKind::Asset;
        cloud.catalog(unsave(asset, "tab-bar")).await.unwrap();
        cloud.catalog(track(asset, CatalogUse::Copy)).await.unwrap();

        let asked = asked.await.unwrap();
        assert!(asked[0].starts_with("GET /api/v1/app/catalog/templates?sort=newest "));
        assert!(!asked[0].to_lowercase().contains("authorization"));
        assert!(
            asked[2].starts_with("GET /api/v1/app/catalog/templates?page=2&q=a+shop+%26+more ")
        );
        assert!(asked[2].contains("Bearer T1"));
        assert!(asked[3].starts_with("POST /api/v1/app/catalog/favorites "));
        assert!(asked[3].contains(r#""id":"crm""#) && asked[3].contains(r#""kind":"template""#));
        assert!(asked[4].starts_with("DELETE /api/v1/app/catalog/favorites/template/crm "));
        assert!(asked[5].contains(r#""action":"use""#));
        assert!(asked[7].starts_with("GET /api/v1/app/catalog/assets?collection=ios&source=1 "));
        assert!(asked[8].starts_with("GET /api/v1/app/catalog/assets/tab-bar "));
        assert!(asked[9].starts_with("DELETE /api/v1/app/catalog/favorites/asset/tab-bar "));
        assert!(
            asked[10].contains(r#""kind":"asset""#) && asked[10].contains(r#""action":"copy""#)
        );
        assert_eq!(asked.len(), 11);
    }

    #[tokio::test]
    async fn a_server_that_is_not_there_is_named_as_that() {
        let cloud = Cloud::at("http://127.0.0.1:9".into(), false);
        cloud.begin().unwrap();
        let error = cloud.finish(CODE).await;
        assert!(error.unwrap_err().to_string().contains("cannot be reached"));
    }

    #[cfg(windows)]
    #[test]
    fn windows_keeps_a_secret_until_it_is_removed() {
        let name = format!("test {}", std::process::id());
        assert_eq!(store::load(&name).unwrap(), None);
        // As long as the token of a real session.
        let secret = "x".repeat(900);
        store::save(&name, &secret).unwrap();
        let loaded = store::load(&name);
        store::remove(&name).unwrap();
        assert_eq!(loaded.unwrap(), Some(secret));
        assert_eq!(store::load(&name).unwrap(), None);
        store::remove(&name).unwrap();
    }
}
