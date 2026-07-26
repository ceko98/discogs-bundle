# Homebrew formula for `crate`.
#
# Copy this file into a tap repository named `homebrew-tap` (so the tap is
# `ceko98/tap`), then:
#
#   brew tap ceko98/tap
#   brew install crate
#
# Node is a dependency rather than something bundled: Homebrew installs it for
# the user, and the offer collector needs a real Node to drive Chrome. A
# single-file binary cannot do that — Playwright's browser launch does not
# survive Bun's compiler, and a Node SEA cannot enable node:sqlite.
#
# To publish a new version:
#   npm publish                                    # from the project root
#   URL=$(npm view crate-spotify-discogs dist.tarball)
#   brew bump-formula-pr --url="$URL" \
#     --sha256="$(curl -sL "$URL" | shasum -a 256 | cut -d' ' -f1)" crate
#
# `brew style` will report the sha256 below until it holds a real checksum.
class Crate < Formula
  desc "Find your Spotify albums on Discogs and buy several from one seller"
  homepage "https://github.com/ceko98/discogs-bundle"
  url "https://registry.npmjs.org/crate-spotify-discogs/-/crate-spotify-discogs-0.1.0.tgz"
  sha256 "REPLACE_WITH_SHA256_OF_THE_TARBALL"
  license "MIT"

  depends_on :macos
  depends_on "node"

  def install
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
