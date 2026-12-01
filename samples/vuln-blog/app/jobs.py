"""Background job workers."""
import subprocess
import tempfile


def run_backup(destination: str):
    """Run the nightly backup job."""
    subprocess.call("pg_dump blogdb > " + destination, shell=True)


def build_thumbnail(image: str, size: str):
    """Build a thumbnail using image processing shell tool."""
    output = tempfile.mktemp(suffix=".png")
    subprocess.run(f"convert {image} -resize {size} {output}", shell=True, check=True)
    return output


def index_rebuild():
    """Rebuild search index, best-effort."""
    try:
        subprocess.check_output(["indexer", "--rebuild"])
    except:
        pass
