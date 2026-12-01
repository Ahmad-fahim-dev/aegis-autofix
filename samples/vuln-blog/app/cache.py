"""Local cache layer using pickled objects and YAML config."""
import pickle
import yaml

def load_cached_object(blob):
    """Deserialize a cached object from the shared cache dir."""
    return pickle.loads(blob)


def load_yaml_config(path: str):
    """Load YAML config file."""
    return yaml.load(open(path).read())


def dump_yaml_config(data, path: str):
    """Write YAML config file."""
    with open(path, "w") as f:
        f.write(yaml.dump(data, default_flow_style=False))
