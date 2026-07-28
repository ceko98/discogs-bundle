# Homebrew formula for `discogs-crate`, which installs the `crate` command.
#
# It builds from the git repository over SSH, which means **the source repo can
# be private**: Homebrew shells out to git, so whatever SSH key already lets you
# `git clone` is what authenticates the download. No npm account, no registry
# tarball, no checksum to keep in sync — versions come from tags.
#
# The tap can be private too. Point `brew tap` at the clone URL explicitly:
#
#   brew tap ceko98/tap git@github.com:ceko98/homebrew-tap.git
#   brew install discogs-crate
#
# Whoever installs it needs read access to both repos with their own SSH key,
# and an unlocked key in ssh-agent (Homebrew cannot answer a passphrase prompt
# during `brew update`).
#
# To cut a new version:
#   git tag v0.1.1 && git push origin v0.1.1
#   # then bump `tag:` and `version` below, and commit that in the tap
#
# If you ever publish to npm instead, swap the url/version pair for:
#   url "https://registry.npmjs.org/crate-spotify-discogs/-/crate-spotify-discogs-0.1.0.tgz"
#   sha256 "<shasum -a 256 of that tarball>"
# and drop `npm ci` / `npm run build:artifacts` from install — a published
# tarball already contains the built app.
class DiscogsCrate < Formula
  desc "Find your Spotify albums on Discogs and buy several from one seller"
  homepage "https://github.com/ceko98/discogs-bundle"
  url "git@github.com:ceko98/discogs-bundle.git", using: :git, tag: "v0.1.0"
  version "0.1.0"
  license "MIT"

  depends_on :macos
  depends_on "node"

  def install
    # The build happens here rather than in npm's `prepare` hook: npm does not
    # install devDependencies when preparing a git dependency, so vite and
    # esbuild would be missing. Homebrew has no such restriction.
    system "npm", "ci"
    system "npm", "run", "build:artifacts"

    system "npm", "install", *std_npm_args
    bin.install_symlink Dir["#{libexec}/bin/*"]
  end

  def caveats
    <<~EOS
      Run `crate` once and it will ask for a Discogs personal access token and a
      Spotify client id, then keep them in your login Keychain.

      Register this redirect URI in the Spotify dashboard, exactly:
        http://127.0.0.1:5173/callback

      The optional offer collector drives the Google Chrome you already have
      installed. `crate doctor` reports whether it can find it.
    EOS
  end

  test do
    # No network, no Keychain, no browser: enough to prove the binary is wired up.
    assert_match "crate config", shell_output("#{bin}/crate --help")
  end
end
