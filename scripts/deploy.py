"""Upload the built game (dist/) to the Hugging Face Space.

Run through `npm run deploy`, which builds and runs the smoke test first.
In cloud sessions the Hugging Face token is added by the network proxy; elsewhere set HF_TOKEN or run `hf auth login`.
"""
import os
import shutil
import sys

# Upload binary files (models) the classic way: the newer Xet storage host is not reachable from cloud sessions.
os.environ.setdefault('HF_HUB_DISABLE_XET', '1')

from huggingface_hub import HfApi

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "dist")
STAGE = os.path.join(ROOT, ".deploy")
SPACE = os.environ.get("HF_SPACE", "Azivandor/emberwild")

if not os.path.isfile(os.path.join(DIST, "index.html")):
    sys.exit("dist/ is missing: run `npm run build` first")

shutil.rmtree(STAGE, ignore_errors=True)
shutil.copytree(DIST, STAGE)
shutil.copy(os.path.join(ROOT, "README.md"), STAGE)  # the README header is the Space's config

if os.path.isfile("/root/.ccr/README.md") and not os.environ.get("HF_TOKEN"):
    os.environ["HF_TOKEN"] = "proxy-injected"  # cloud session: the proxy replaces this with the saved token

commit = HfApi().upload_folder(
    folder_path=STAGE,
    repo_id=SPACE,
    repo_type="space",
    commit_message="Deploy " + os.popen(f"git -C {ROOT} rev-parse --short HEAD").read().strip(),
    # Remove files from earlier deploys that this build no longer has (old hashed bundles, the prototype's lib/).
    delete_patterns=["*.js", "*.css", "*.html", "assets/*", "lib/*"],
)
shutil.rmtree(STAGE, ignore_errors=True)
print("Deployed:", commit.commit_url)
print("Play at: https://huggingface.co/spaces/" + SPACE)
